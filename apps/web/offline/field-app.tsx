import { useTranslations } from "next-intl";
import { fieldPreparationTarget } from "../lib/offline/field-navigation";
import { FieldShell, type ClinicConnection } from "./field-shell";
import { createPortal } from "react-dom";
import { useEffect, useRef, useState } from "react";
import { createTRPCClient, httpBatchLink, TRPCClientError } from "@trpc/client";
import superjson from "superjson";
import type { AppRouter } from "../server/routers/_app";
import { Button } from "../components/ui/button";
import { soapVisibleText } from "../lib/records/soap-content";
import { useOnlineStatus } from "../lib/use-online-status";
import {
  fieldTotals,
  assertFieldWorkspaceCapacity,
  fieldWorkspaceExists,
  newFieldEntry,
  openFieldWorkspace,
  parseFieldBackup,
  serializeFieldBackup,
  validateFieldSubmission,
  type FieldEntry,
  type FieldVisit,
  type FieldWorkspace,
} from "../lib/offline/field";
import type {
  EncryptedDeviceVault,
  EncryptedVaultRecovery,
} from "../lib/offline/encrypted-vault";
import { prepareOfflineShell } from "./prepare-shell";

const api = createTRPCClient<AppRouter>({
  links: [
    httpBatchLink({
      url: "/api/trpc",
      transformer: superjson,
      methodOverride: "POST",
      fetch: (url, init) =>
        fetch(url, { ...init, cache: "no-store", credentials: "same-origin" }),
    }),
  ],
});
const control =
  "mt-1 block w-full rounded-md border border-input bg-background p-3 text-base";
const labels = {
  subjective: "History",
  objective: "Examination",
  assessment: "Assessment",
  plan: "Plan and instructions",
};
const dollars = (cents: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(
    cents / 100,
  );
const message = (error: unknown) =>
  error instanceof Error
    ? error.message
    : "Unable to finish. Your saved device copy has been kept.";
function download(contents: string, filename: string) {
  const url = URL.createObjectURL(
    new Blob([contents], { type: "application/json" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function FieldApp() {
  const tr = useTranslations("offlineFieldApp");
  const online = useOnlineStatus();
  const [connection, setConnection] = useState<ClinicConnection>("checking");
  const [connectionCheck, setConnectionCheck] = useState(0);
  const [target, setTarget] = useState(() =>
    fieldPreparationTarget(location.hash),
  );
  const [section, setSection] = useState<"notes" | "treatments" | "checkout">(
    "notes",
  );
  useEffect(() => {
    const update = () => setTarget(fieldPreparationTarget(location.hash));
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  useEffect(() => {
    let active = true;
    if (!online) {
      setConnection("unreachable");
      return;
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    setConnection("checking");
    void api.offlineField.session
      .query(undefined, { signal: controller.signal })
      .then(
        () => {
          if (active) setConnection("connected");
        },
        (error) => {
          if (active)
            setConnection(
              error instanceof TRPCClientError &&
                error.data?.code === "UNAUTHORIZED"
                ? "signed-out"
                : error instanceof TRPCClientError &&
                    error.data?.code === "FORBIDDEN"
                  ? "access-denied"
                  : "unreachable",
            );
        },
      )
      .finally(() => clearTimeout(timeout));
    return () => {
      active = false;
      controller.abort();
      clearTimeout(timeout);
    };
  }, [online, connectionCheck]);
  useEffect(() => {
    const check = () => {
      if (document.visibilityState === "visible")
        setConnectionCheck((value) => value + 1);
    };
    const timer = setInterval(check, 30_000);
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);
  const [workspace, setWorkspace] = useState<FieldWorkspace | null>(null);
  const current = useRef<FieldWorkspace | null>(null);
  const vault = useRef<EncryptedDeviceVault<FieldWorkspace> | null>(null);
  const [exists, setExists] = useState<boolean | null>(null);
  const [passphrase, setPassphrase] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [dirty, setDirty] = useState(false);
  const dirtyRef = useRef(false);
  const failed = useRef(false);
  const [storageFailed, setStorageFailed] = useState(false);
  const recovery = useRef<EncryptedVaultRecovery | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<
    Awaited<ReturnType<typeof api.offlineField.patients.query>>
  >([]);
  const [day, setDay] = useState(new Date().toLocaleDateString("en-CA"));
  const [visits, setVisits] = useState<
    Awaited<ReturnType<typeof api.offlineField.day.query>>
  >([]);
  const [serviceId, setServiceId] = useState("");
  const [restore, setRestore] = useState<EncryptedVaultRecovery | null>(null);
  const [onlineRecovery, setOnlineRecovery] = useState(0);
  const [clock, setClock] = useState(Date.now());
  const entry =
    workspace?.entries.find((e) => e.packet.id === selected) ?? null;
  const expired = !!entry && clock >= Date.parse(entry.packet.expiresAt);
  const locked =
    busy || storageFailed || expired || !entry?.started || !!entry?.submission;
  const totals = entry ? fieldTotals(entry.packet, entry.draft) : null;

  useEffect(() => {
    void fieldWorkspaceExists()
      .then(setExists)
      .catch((e) => {
        setError(message(e));
        setExists(false);
      });
  }, []);
  useEffect(() => {
    const id = setInterval(() => setClock(Date.now()), 1000);
    const before = (event: BeforeUnloadEvent) => {
      if (dirtyRef.current || failed.current || recovery.current) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", before);
    return () => {
      clearInterval(id);
      window.removeEventListener("beforeunload", before);
    };
  }, []);
  useEffect(() => {
    if (!workspace || !dirty || failed.current) return;
    const timer = setTimeout(() => {
      void persist(workspace).catch((e) => setError(message(e)));
    }, 500);
    return () => clearTimeout(timer);
  }, [workspace, dirty]);
  useEffect(() => {
    if (!online) setOnlineRecovery(0);
  }, [online]);
  useEffect(() => {
    if (!workspace) return;
    const expiry = Math.max(
      ...workspace.entries.map((e) => Date.parse(e.packet.expiresAt)),
      0,
    );
    if (
      expiry &&
      clock >= expiry &&
      clock >= onlineRecovery &&
      !busyRef.current
    )
      void run(async () => {
        if (dirtyRef.current && !failed.current)
          await persist(current.current!);
        if (failed.current)
          recovery.current = await vault.current!.sealForRecovery(
            current.current!,
          );
        current.current = null;
        vault.current = null;
        setWorkspace(null);
        setNotice(
          tr("offlineAccessExpiredReconnectAndSignIn"),
        );
      });
  }, [clock, workspace, onlineRecovery]);

  async function run(action: () => Promise<void>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    setNotice("");
    try {
      await action();
    } catch (e) {
      setError(message(e));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  function show(value: FieldWorkspace) {
    current.current = value;
    setWorkspace(value);
  }
  async function persist(value: FieldWorkspace) {
    try {
      await vault.current!.save(value);
      if (current.current === value) {
        dirtyRef.current = false;
        setDirty(false);
        setNotice(tr("encryptedDeviceCopySaved"));
      }
    } catch (e) {
      failed.current = true;
      setStorageFailed(true);
      setNotice("");
      throw new Error(
        `Device storage failed. Keep this tab open and download an encrypted backup before continuing. ${message(e)}`,
      );
    }
  }
  async function commit(value: FieldWorkspace) {
    assertFieldWorkspaceCapacity(value);
    show(value);
    dirtyRef.current = true;
    setDirty(true);
    await persist(value);
  }
  function changeDraft(patch: Partial<FieldVisit>) {
    if (!entry || locked || !current.current) return;
    const next = {
      ...current.current,
      entries: current.current.entries.map((e) =>
        e.packet.id === entry.packet.id
          ? { ...e, draft: { ...e.draft, ...patch } }
          : e,
      ),
    };
    try {
      assertFieldWorkspaceCapacity(next);
    } catch (error) {
      setError(message(error));
      return;
    }
    show(next);
    dirtyRef.current = true;
    setDirty(true);
    setNotice(tr("savingEncryptedDeviceCopy"));
  }
  async function unlock() {
    const secret = passphrase;
    setPassphrase("");
    setConfirmation("");
    let session: Awaited<
      ReturnType<typeof api.offlineField.session.query>
    > | null = null;
    if (online) {
      try {
        session = await api.offlineField.session.query();
      } catch (error) {
        // A network interface can be up with no route to the server. Authorization
        // denials still fail closed; only transport failures allow the device lease.
        if (!(error instanceof TRPCClientError) || error.data?.code)
          throw error;
      }
    }
    const opened = await openFieldWorkspace(
      secret,
      restore ?? recovery.current ?? undefined,
    );
    let value = opened.value;
    if (!value) {
      if (!session?.enabled)
        throw new Error(
          "Sign in to an enabled field pilot online before creating this workspace.",
        );
      value = {
        version: 1,
        userId: session.userId,
        practiceId: session.practiceId,
        entries: [],
      };
    }
    if (
      session &&
      (session.userId !== value.userId ||
        session.practiceId !== value.practiceId)
    )
      throw new Error("Sign in as the owner of this workspace.");
    if (
      !session &&
      (!value.entries.length ||
        value.entries.every(
          (e) =>
            Date.now() >= Date.parse(e.packet.expiresAt) ||
            Date.now() < Date.parse(e.packet.preparedAt),
        ))
    )
      throw new Error("Reconnect and sign in to recover expired offline work.");
    setOnlineRecovery(session ? Date.now() + 300_000 : 0);
    vault.current = opened.vault;
    failed.current = false;
    setStorageFailed(false);
    // Persist setup even before the first patient is prepared, so returning from
    // a chart or schedule link unlocks the same device workspace.
    if (!opened.value || restore || recovery.current)
      await opened.vault.save(value);
    recovery.current = null;
    setRestore(null);
    show(value);
    setExists(true);
    setSelected(value.entries[0]?.packet.id ?? null);
    setSection(value.entries[0]?.submission ? "checkout" : "notes");
    dirtyRef.current = false;
    setDirty(false);
    if (session) {
      await prepareOfflineShell();
      await navigator.storage?.persist?.();
    }
  }
  async function prepare(patientId: string, appointmentId?: string) {
    if (!current.current || dirtyRef.current || failed.current)
      throw new Error("Wait for your existing work to finish saving first.");
    if (current.current.entries.length >= 20)
      throw new Error(
        "Remove a synchronized visit before preparing more than 20.",
      );
    if (
      current.current.entries.some(
        (e) =>
          !e.result &&
          (appointmentId
            ? e.packet.appointment?.id === appointmentId
            : e.packet.patientId === patientId),
      )
    )
      throw new Error(
        "This patient already has a prepared visit on this device.",
      );
    await prepareOfflineShell();
    const packet = await api.offlineField.prepare.mutate({
      patientId,
      appointmentId,
    });
    await commit({
      ...current.current,
      entries: [...current.current.entries, newFieldEntry(packet)],
    });
    setSelected(packet.id);
    setSection("notes");
    setServiceId("");
  }
  async function seal() {
    if (!entry || !current.current) return;
    if (dirtyRef.current) await persist(current.current);
    const submission = {
      packet: entry.packet,
      visit: { ...entry.draft, issuedAt: new Date().toISOString() },
    };
    validateFieldSubmission(submission);
    await commit({
      ...current.current!,
      entries: current.current!.entries.map((e) =>
        e.packet.id === entry.packet.id ? { ...e, submission } : e,
      ),
    });
    setNotice(
      tr("receiptSavedOnThisDeviceYouCan"),
    );
  }
  async function sync(item: FieldEntry) {
    if (!item.submission || !current.current || failed.current)
      throw new Error("Save and issue this visit before synchronizing.");
    const session = await api.offlineField.session.query();
    if (
      session.userId !== current.current.userId ||
      session.practiceId !== current.current.practiceId
    )
      throw new Error("Sign in as the workspace owner.");
    const result = await api.offlineField.sync.mutate(item.submission);
    await commit({
      ...current.current,
      entries: current.current.entries.map((e) =>
        e.packet.id === item.packet.id ? { ...e, result } : e,
      ),
    });
    setNotice(
      tr("visitSynchronizedReviewAndSignTheNote"),
    );
  }
  async function backup() {
    const sealed =
      current.current && vault.current
        ? await vault.current.sealForRecovery(current.current)
        : recovery.current;
    if (!sealed)
      throw new Error("Unlock your workspace before downloading a backup.");
    download(
      serializeFieldBackup(sealed),
      `openvpm-field-backup-${new Date().toISOString().slice(0, 10)}.json`,
    );
    setNotice(
      tr("encryptedBackupDownloadedKeepItWithYour"),
    );
  }
  const canEdit = entry && !locked;
  return (
    <FieldShell
      online={online}
      connection={connection}
      checkConnection={() => setConnectionCheck((value) => value + 1)}
      busy={busy}
    >
      <main
        id="field-main"
        tabIndex={-1}
        className="mx-auto max-w-6xl p-4 outline-none sm:p-6"
      >
        <style>{`@media print { body > *:not(#field-receipt) { display:none!important } #field-receipt { display:block!important;padding:12px;font-size:12px } #field-receipt p { overflow-wrap:anywhere } }`}</style>
        <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs font-medium uppercase tracking-wider text-primary">
              {tr("mobileCare")}
            </p>
            <h2 className="mt-1 font-heading text-2xl font-semibold">
              {tr("yourFieldDay")}
            </h2>
            <p className="mt-2 text-sm text-muted-foreground">
              {tr("prepareWhileConnectedRecordCareOfflineSynchronize")}
            </p>
          </div>
          {workspace && (
            <div
              className="flex flex-wrap gap-3 text-sm"
              aria-label={tr("fieldDayStatus")}
            >
              <div className="rounded-lg border bg-background px-4 py-2">
                <strong>
                  {workspace.entries.filter((e) => !e.started).length}
                </strong>{" "}
                {tr("ready")}
              </div>
              <div className="rounded-lg border bg-background px-4 py-2">
                <strong>
                  {
                    workspace.entries.filter((e) => e.started && !e.submission)
                      .length
                  }
                </strong>{" "}
                {tr("inProgress")}
              </div>
              <div className="rounded-lg border bg-background px-4 py-2">
                <strong>
                  {
                    workspace.entries.filter((e) => e.submission && !e.result)
                      .length
                  }
                </strong>{" "}
                {tr("awaitingSync")}
              </div>
            </div>
          )}
        </div>
        {workspace && (
          <div
            className="mb-4 flex flex-wrap justify-between gap-2 rounded-lg border bg-background px-4 py-3 text-sm"
            aria-label={tr("deviceSaveStatus")}
          >
            <span>
              {storageFailed
                ? tr("deviceSaveFailedKeepThisTabOpen")
                : dirty
                  ? tr("savingToThisDevice")
                  : tr("savedOnThisDeviceEncrypted")}
            </span>
            <span className="text-muted-foreground">
              {entry?.result
                ? tr("selectedVisitSyncedToClinic")
                : tr("deviceSavesAreNotYetClinicRecords")}
            </span>
          </div>
        )}
        {error && (
          <div
            role="alert"
            className="mb-4 rounded-lg border border-red-300 bg-red-50 p-4 text-red-900"
          >
            {error}
          </div>
        )}
        {notice && (
          <p
            role="status"
            className={
              notice === "Encrypted device copy saved"
                ? "sr-only"
                : "mb-4 rounded-lg border p-3"
            }
          >
            {notice}
          </p>
        )}
        {recovery.current && (
          <p className="mb-4 text-red-800">
            {tr("theNewestRecoveryCopyExistsOnlyIn")}
            <Button onClick={() => void run(backup)}>
              {tr("downloadRecoveryBackup")}
            </Button>
          </p>
        )}
        {!workspace ? (
          <section className="mx-auto max-w-xl rounded-xl border bg-background p-6 sm:p-8">
            <p className="mb-2 text-xs font-medium uppercase tracking-wider text-primary">
              {exists ? tr("welcomeBack") : tr("oneTimeDeviceSetup")}
            </p>
            <h2 className="text-xl font-semibold">
              {exists ? tr("unlockFieldWorkspace") : tr("prepareATrustedDevice")}
            </h2>
            <p className="my-3 text-sm">
              {tr("preparePatientsBeforeLeavingInternetAccessUse")}
            </p>
            {!exists && (
              <p className="mb-4 rounded-md bg-surface p-3 text-sm">
                {tr("chooseAtLeast12CharactersKeepThe")}
              </p>
            )}
            {target && (
              <p className="mb-4 text-sm text-primary">
                {tr("yourSelected")} {target.appointmentId ? tr("appointment") : tr("patient")}{" "}
                {tr("isReadyToPrepareAfterYouUnlock")}
              </p>
            )}
            <label>
              {tr("fieldPassphrase")}
              <input
                className={control}
                type="password"
                autoComplete="off"
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
              />
            </label>
            {!exists && !restore && (
              <label className="mt-3 block">
                {tr("confirmFieldPassphrase")}
                <input
                  className={control}
                  type="password"
                  autoComplete="off"
                  value={confirmation}
                  onChange={(e) => setConfirmation(e.target.value)}
                />
              </label>
            )}
            <Button
              className="mt-4"
              disabled={
                busy ||
                exists === null ||
                passphrase.length < 12 ||
                (!exists && !restore && passphrase !== confirmation)
              }
              onClick={() => void run(unlock)}
            >
              {exists || restore
                ? tr("unlockFieldWorkspace")
                : tr("createFieldWorkspace")}
            </Button>
            {!exists && (
              <details className="mt-5">
                <summary className="cursor-pointer text-sm text-muted-foreground">
                  {tr("restoreASavedBackup")}
                </summary>
                <label className="mt-5 block text-sm">
                  {tr("restoreAnEncryptedFieldBackup")}
                  <input
                    className={control}
                    type="file"
                    accept="application/json,.json"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f)
                        void run(async () => {
                          if (f.size > 11_000_000)
                            throw new Error("Backup is too large.");
                          setRestore(parseFieldBackup(await f.text()));
                          setNotice(
                            tr("enterTheBackupsOriginalPassphraseToRestore"),
                          );
                        });
                    }}
                  />
                </label>
              </details>
            )}
            <a
              className="mt-5 block text-teal-700 underline"
              href="/login"
              target="_blank"
              rel="noreferrer"
            >
              {tr("signInOnline")}
            </a>
          </section>
        ) : (
          <>
            <div className="mb-4 grid items-start gap-3 lg:grid-cols-2">
              <details className="rounded-lg border bg-background px-4 py-3">
                <summary className="cursor-pointer text-sm font-medium">
                  {tr("deviceRecovery")}
                </summary>
                <p className="mt-3 text-sm text-muted-foreground">
                  {tr("downloadABackupBeforeLeavingAndAfter")}
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => void run(backup)}
                  >
                    {tr("downloadEncryptedBackup")}
                  </Button>
                  <Button
                    variant="outline"
                    disabled={busy || dirty || storageFailed}
                    onClick={() => {
                      current.current = null;
                      vault.current = null;
                      setWorkspace(null);
                    }}
                  >
                    {tr("lockWorkspace")}
                  </Button>
                  <a
                    className="self-center px-2 text-sm underline"
                    href="/offline/index.html"
                  >
                    {tr("offlineChartNotes")}
                  </a>
                </div>
              </details>
              {target && (
                <section
                  className="rounded-xl border border-primary/30 bg-background p-4 lg:col-span-2 lg:order-first"
                  aria-label={tr("selectedFieldPreparation")}
                >
                  <h3 className="font-semibold">
                    {tr("prepareSelected")}{" "}
                    {target.appointmentId ? tr("appointment") : tr("patient")}
                  </h3>
                  <p className="my-2 text-sm text-muted-foreground">
                    {tr("saveThisChartAndServicePricesOn")}
                  </p>
                  <Button
                    disabled={!online || busy || dirty || storageFailed}
                    onClick={() =>
                      void run(async () => {
                        const existing = current.current?.entries.find(
                          (e) =>
                            !e.result &&
                            (target.appointmentId
                              ? e.packet.appointment?.id ===
                                target.appointmentId
                              : e.packet.patientId === target.patientId),
                        );
                        if (existing) {
                          setSelected(existing.packet.id);
                          setSection(
                            existing.submission ? "checkout" : "notes",
                          );
                        } else
                          await prepare(target.patientId, target.appointmentId);
                        history.replaceState(null, "", location.pathname);
                        setTarget(null);
                      })
                    }
                  >
                    {tr("prepareSelected")}{" "}
                    {target.appointmentId ? tr("appointment") : tr("patient")}
                  </Button>
                </section>
              )}
              <details
                className={`rounded-lg border bg-background px-4 py-3 ${!workspace.entries.length ? "lg:col-span-2" : ""}`}
                open={!workspace.entries.length}
              >
                <summary className="cursor-pointer font-semibold">
                  {tr("prepareVisitsWhileConnected")}
                </summary>
                <p className="my-3 text-sm">
                  {tr("preparationSavesADatedSnapshotSelectEach")}
                </p>
                <div className="flex flex-wrap items-end gap-2">
                  <label className="flex-1">
                    {tr("patientOrOwnerSurname")}
                    <input
                      className={control}
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                    />
                  </label>
                  <Button
                    disabled={!online || busy}
                    onClick={() =>
                      void run(async () =>
                        setMatches(
                          await api.offlineField.patients.query({ query }),
                        ),
                      )
                    }
                  >
                    {tr("findPatients")}
                  </Button>
                </div>
                <ul className="my-3 space-y-2">
                  {matches.map((p) => (
                    <li
                      key={p.id}
                      className="flex items-center justify-between gap-3 border-b py-2"
                    >
                      <span>
                        {p.name} · {p.clientName}
                      </span>
                      <Button
                        variant="outline"
                        disabled={busy || !online || dirty || storageFailed}
                        onClick={() => void run(() => prepare(p.id))}
                      >
                        {tr("prepare")} {p.name}
                      </Button>
                    </li>
                  ))}
                </ul>
                <div className="flex flex-wrap items-end gap-2">
                  <label>
                    {tr("appointmentsOnThisDevicesDate")}
                    <input
                      className={control}
                      type="date"
                      value={day}
                      onChange={(e) => setDay(e.target.value)}
                    />
                  </label>
                  <Button
                    variant="outline"
                    disabled={!online || busy || !day}
                    onClick={() =>
                      void run(async () => {
                        const start = new Date(`${day}T00:00:00`);
                        const end = new Date(start);
                        end.setDate(end.getDate() + 1);
                        setVisits(
                          await api.offlineField.day.query({
                            start: start.toISOString(),
                            end: end.toISOString(),
                          }),
                        );
                      })
                    }
                  >
                    {tr("findMyAppointments")}
                  </Button>
                </div>
                <ul>
                  {visits.map((v) => (
                    <li
                      key={v.id}
                      className="flex items-center justify-between border-b py-2"
                    >
                      <span>
                        {v.name} · {new Date(v.time).toLocaleTimeString()}
                      </span>
                      <Button
                        variant="outline"
                        disabled={busy || dirty || storageFailed}
                        onClick={() =>
                          void run(() => prepare(v.patientId, v.id))
                        }
                      >
                        {tr("prepareAppointment")}
                      </Button>
                    </li>
                  ))}
                </ul>
              </details>
            </div>
            <div className="grid gap-6 lg:grid-cols-[220px_minmax(0,1fr)]">
              <nav aria-label={tr("preparedVisits")} className="space-y-2">
                <h3 className="mb-3 text-sm font-semibold">
                  {tr("patientsOnThisDevice")}
                </h3>
                {!workspace.entries.length && (
                  <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
                    {tr("noPatientsPreparedYetUseThePreparation")}
                  </p>
                )}
                {workspace.entries.map((e) => (
                  <button
                    key={e.packet.id}
                    className={`w-full rounded-lg border p-3 text-left ${selected === e.packet.id ? "border-primary bg-primary/10" : "bg-background"}`}
                    disabled={busy || dirty || storageFailed}
                    onClick={() => {
                      setSelected(e.packet.id);
                      setSection(e.submission ? "checkout" : "notes");
                      setServiceId("");
                      setError(null);
                    }}
                  >
                    <strong className="block">{e.packet.patient.name}</strong>
                    <span className="text-sm text-muted-foreground">
                      {e.result
                        ? tr("synchronized")
                        : e.submission
                          ? tr("receiptSavedAwaitingSync")
                          : e.started
                            ? tr("visitInProgress")
                            : tr("readyToStart")}
                    </span>
                  </button>
                ))}
              </nav>
              {entry ? (
                <article className="min-w-0 space-y-4">
                  <section className="rounded-xl border bg-background p-4 sm:p-5">
                    <h2 className="font-heading text-xl font-semibold">
                      {entry.packet.patient.name}
                    </h2>
                    <p>
                      {entry.packet.patient.species} ·{" "}
                      {entry.packet.patient.breed ?? tr("breedNotRecorded")}
                    </p>
                    <p className="mt-2">
                      {entry.packet.client.name} ·{" "}
                      {entry.packet.client.phone ?? tr("noPhoneRecorded")}
                    </p>
                    <p>{entry.packet.client.address}</p>
                    <p className="mt-3 text-sm text-muted-foreground">
                      {tr("prepared")}{" "}
                      {new Date(entry.packet.preparedAt).toLocaleString()} {tr("offlineUntil")}{" "}
                      {new Date(entry.packet.expiresAt).toLocaleString()}
                    </p>
                    <div className="mt-4 rounded-lg bg-amber-50 p-3">
                      <strong>{tr("recordedAllergies")}</strong>
                      {entry.packet.allergies.length ? (
                        <ul>
                          {entry.packet.allergies.map((a, i) => (
                            <li key={i}>
                              {a.allergen} · {a.severity} · {a.reaction}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p>{tr("noAllergiesRecordedInThisSnapshot")}</p>
                      )}
                    </div>
                    <details className="mt-4">
                      <summary className="cursor-pointer font-medium">
                        {tr("medicationVaccinationAndChartHistory")}
                      </summary>
                      <h3 className="mt-3 font-semibold">
                        {tr("medicationsRecordedActiveAtPreparation")}
                      </h3>
                      <ul>
                        {entry.packet.medications.map((m, i) => (
                          <li key={i}>
                            {m.name} · {m.dosage} · {m.frequency} —{" "}
                            {m.instructions}
                          </li>
                        ))}
                      </ul>
                      <h3 className="mt-3 font-semibold">
                        {tr("latestRecordedVaccinations")}
                      </h3>
                      <ul>
                        {entry.packet.vaccinations.map((v, i) => (
                          <li key={i}>
                            {v.name} ·{" "}
                            {new Date(v.administeredAt).toLocaleDateString()} {tr("due")} {v.nextDueDate ?? tr("notRecorded")}
                          </li>
                        ))}
                      </ul>
                      <h3 className="mt-3 font-semibold">
                        {tr("latestFinalizedVisitNotes")}
                      </h3>
                      {entry.packet.history.map((n, i) => (
                        <div key={i} className="my-3">
                          <p>{new Date(n.at).toLocaleDateString()}</p>
                          {Object.entries(n.sections).map(([key, text]) => (
                            <p key={key} className="whitespace-pre-wrap">
                              <strong>{key}: </strong>
                              {soapVisibleText(text)}
                            </p>
                          ))}
                        </div>
                      ))}
                      <h3 className="mt-3 font-semibold">{tr("latestChartNotes")}</h3>
                      {entry.packet.notes.map((n, i) => (
                        <p key={i} className="my-2 whitespace-pre-wrap">
                          {n.content}
                        </p>
                      ))}
                    </details>
                    {!entry.started && (
                      <Button
                        className="mt-4"
                        disabled={busy || expired || storageFailed}
                        onClick={() =>
                          void run(async () => {
                            await commit({
                              ...current.current!,
                              entries: current.current!.entries.map((e) =>
                                e.packet.id === entry.packet.id
                                  ? {
                                      ...e,
                                      started: true,
                                      draft: {
                                        ...e.draft,
                                        startedAt: new Date().toISOString(),
                                      },
                                    }
                                  : e,
                              ),
                            });
                          })
                        }
                      >
                        {tr("startFieldVisit")}
                      </Button>
                    )}
                    {expired && (
                      <p className="mt-3 text-amber-900">
                        {tr("offlinePreparationExpiredExistingIssuedReceiptsCan")}
                      </p>
                    )}
                  </section>
                  {entry.started && (
                    <nav
                      className="sticky top-0 z-10 flex flex-wrap gap-2 rounded-xl border bg-background p-2 shadow-sm"
                      aria-label={tr("visitSections")}
                    >
                      {(
                        [
                          ["notes", "1. Notes"],
                          ["treatments", "2. Treatments"],
                          ["checkout", "3. Checkout"],
                        ] as const
                      ).map(([key, label]) => (
                        <Button
                          key={key}
                          variant={section === key ? "default" : "ghost"}
                          aria-pressed={section === key}
                          onClick={() => setSection(key)}
                        >
                          {label}
                        </Button>
                      ))}
                    </nav>
                  )}
                  <section
                    hidden={!entry.started || section !== "notes"}
                    aria-label={tr("visitNote")}
                    className="rounded-xl border bg-background p-4 sm:p-5"
                  >
                    <h2 className="text-xl font-semibold">{tr("visitNote")}</h2>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {tr("notesSaveOnThisDeviceReviewAnd")}
                    </p>
                    {Object.entries(labels).map(([key, label]) => (
                      <label key={key} className="mt-3 block">
                        {label}
                        <textarea
                          className={control}
                          rows={3}
                          maxLength={10000}
                          disabled={locked}
                          value={
                            entry.draft.sections[key as keyof typeof labels]
                          }
                          onChange={(e) =>
                            changeDraft({
                              sections: {
                                ...entry.draft.sections,
                                [key]: e.target.value,
                              },
                            })
                          }
                        />
                      </label>
                    ))}
                    <Button
                      className="mt-4"
                      variant="outline"
                      onClick={() => setSection("treatments")}
                    >
                      {tr("continueToTreatments")}
                    </Button>
                  </section>
                  <section
                    hidden={!entry.started || section !== "treatments"}
                    aria-label={tr("servicesAndCharges")}
                    className="rounded-xl border bg-background p-4 sm:p-5"
                  >
                    <h2 className="text-xl font-semibold">
                      {tr("servicesAndCharges")}
                    </h2>
                    <div className="my-3 flex items-end gap-2">
                      <label className="flex-1">
                        {tr("preparedService")}
                        <select
                          className={control}
                          disabled={locked}
                          value={serviceId}
                          onChange={(e) => setServiceId(e.target.value)}
                        >
                          <option value="">{tr("chooseAService")}</option>
                          {entry.packet.services
                            .filter(
                              (s) =>
                                !entry.draft.charges.some(
                                  (c) => c.serviceId === s.id,
                                ),
                            )
                            .map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.name} · ${s.price}
                              </option>
                            ))}
                        </select>
                      </label>
                      <Button
                        disabled={locked || !serviceId}
                        onClick={() => {
                          changeDraft({
                            charges: [
                              ...entry.draft.charges,
                              { serviceId, quantity: 1 },
                            ],
                          });
                          setServiceId("");
                        }}
                      >
                        {tr("addCharge")}
                      </Button>
                    </div>
                    {totals?.lines.map((line) => (
                      <div
                        key={line.id}
                        className="flex items-end gap-3 border-b py-2"
                      >
                        <span className="flex-1">
                          {line.name} · {dollars(line.lineTotalCents)}
                        </span>
                        <label className="w-24">
                          {tr("quantity")}
                          <input
                            className={control}
                            aria-label={tr("quantityFor", { name: String(line.name) })}
                            type="number"
                            min="1"
                            max="100"
                            disabled={locked}
                            value={line.quantity}
                            onChange={(e) => {
                              const q = Number(e.target.value);
                              if (Number.isInteger(q) && q >= 1 && q <= 100)
                                changeDraft({
                                  charges: entry.draft.charges.map((c) =>
                                    c.serviceId === line.id
                                      ? { ...c, quantity: q }
                                      : c,
                                  ),
                                });
                            }}
                          />
                        </label>
                        <Button
                          variant="outline"
                          disabled={
                            locked ||
                            entry.draft.vaccinations.some(
                              (v) => v.serviceId === line.id,
                            )
                          }
                          onClick={() =>
                            changeDraft({
                              charges: entry.draft.charges.filter(
                                (c) => c.serviceId !== line.id,
                              ),
                            })
                          }
                        >
                          {tr("remove")}
                        </Button>
                      </div>
                    ))}
                    <p className="mt-4">
                      {tr("subtotal")} {dollars(totals?.subtotalCents ?? 0)} {tr("tax")}{" "}
                      {dollars(totals?.taxCents ?? 0)} ·{" "}
                      <strong>{tr("total")} {dollars(totals?.totalCents ?? 0)}</strong>
                    </p>
                    <p className="mt-2 text-sm text-muted-foreground">
                      {tr("serviceChargesOnlyProductStockAndMedication")}
                    </p>
                  </section>
                  <section
                    hidden={!entry.started || section !== "treatments"}
                    aria-label={tr("vaccinationsGiven")}
                    className="rounded-xl border bg-background p-4 sm:p-5"
                  >
                    <h2 className="text-xl font-semibold">
                      {tr("vaccinationsGiven")}
                    </h2>
                    <p className="my-2 text-sm">
                      {tr("eachVaccinationMustMatchAChargeAdministration")}
                    </p>
                    {entry.draft.vaccinations.map((v, i) => (
                      <fieldset
                        key={v.id}
                        disabled={locked}
                        className="my-4 rounded-lg border p-4"
                      >
                        <legend>{tr("vaccination")} {i + 1}</legend>
                        <div className="grid gap-3 sm:grid-cols-2">
                          {(
                            [
                              ["vaccineName", "Vaccine"],
                              ["productName", "Product"],
                              ["manufacturer", "Manufacturer"],
                              ["lotNumber", "Lot number"],
                              ["rabiesTagNumber", "Rabies tag"],
                            ] as const
                          ).map(([key, label]) => (
                            <label key={key}>
                              {label}
                              <input
                                className={control}
                                value={v[key]}
                                maxLength={
                                  key === "lotNumber" ||
                                  key === "rabiesTagNumber"
                                    ? 64
                                    : key === "manufacturer"
                                      ? 128
                                      : 255
                                }
                                onChange={(e) =>
                                  changeDraft({
                                    vaccinations: entry.draft.vaccinations.map(
                                      (x) =>
                                        x.id === v.id
                                          ? { ...x, [key]: e.target.value }
                                          : x,
                                    ),
                                  })
                                }
                              />
                            </label>
                          ))}
                          <label>
                            {tr("serviceCharge")}
                            <select
                              className={control}
                              value={v.serviceId}
                              onChange={(e) =>
                                changeDraft({
                                  vaccinations: entry.draft.vaccinations.map(
                                    (x) =>
                                      x.id === v.id
                                        ? { ...x, serviceId: e.target.value }
                                        : x,
                                  ),
                                })
                              }
                            >
                              {totals?.lines
                                .filter(
                                  (l) =>
                                    l.id === v.serviceId ||
                                    !entry.draft.vaccinations.some(
                                      (x) => x.serviceId === l.id,
                                    ),
                                )
                                .map((l) => (
                                  <option key={l.id} value={l.id}>
                                    {l.name}
                                  </option>
                                ))}
                            </select>
                          </label>
                          {(
                            [
                              ["productExpirationDate", "Product expiration"],
                              ["nextDueDate", "Next due date"],
                            ] as const
                          ).map(([key, label]) => (
                            <label key={key}>
                              {label}
                              <input
                                type="date"
                                className={control}
                                value={v[key] ?? ""}
                                onChange={(e) =>
                                  changeDraft({
                                    vaccinations: entry.draft.vaccinations.map(
                                      (x) =>
                                        x.id === v.id
                                          ? {
                                              ...x,
                                              [key]: e.target.value || null,
                                            }
                                          : x,
                                    ),
                                  })
                                }
                              />
                            </label>
                          ))}
                          <label>
                            {tr("doseType")}
                            <select
                              className={control}
                              value={v.doseType}
                              onChange={(e) =>
                                changeDraft({
                                  vaccinations: entry.draft.vaccinations.map(
                                    (x) =>
                                      x.id === v.id
                                        ? {
                                            ...x,
                                            doseType: e.target.value as
                                              | "initial"
                                              | "booster",
                                          }
                                        : x,
                                  ),
                                })
                              }
                            >
                              <option value="initial">{tr("initial")}</option>
                              <option value="booster">{tr("booster")}</option>
                            </select>
                          </label>
                        </div>
                        <p className="my-2 text-sm">
                          {tr("recordedAt")}{" "}
                          {new Date(v.administeredAt).toLocaleString()}
                        </p>
                        <Button
                          variant="outline"
                          onClick={() =>
                            changeDraft({
                              vaccinations: entry.draft.vaccinations.filter(
                                (x) => x.id !== v.id,
                              ),
                            })
                          }
                        >
                          {tr("removeVaccination")}
                        </Button>
                      </fieldset>
                    ))}
                    <Button
                      variant="outline"
                      disabled={
                        !canEdit ||
                        entry.draft.vaccinations.length >= 30 ||
                        !totals?.lines.some(
                          (l) =>
                            !entry.draft.vaccinations.some(
                              (v) => v.serviceId === l.id,
                            ),
                        )
                      }
                      onClick={() => {
                        const s = totals!.lines.find(
                          (l) =>
                            !entry.draft.vaccinations.some(
                              (v) => v.serviceId === l.id,
                            ),
                        )!;
                        changeDraft({
                          vaccinations: [
                            ...entry.draft.vaccinations,
                            {
                              id: crypto.randomUUID(),
                              vaccineName: s.name,
                              productName: "",
                              manufacturer: "",
                              lotNumber: "",
                              productExpirationDate: null,
                              administeredAt: new Date().toISOString(),
                              nextDueDate: null,
                              doseType: "initial",
                              rabiesTagNumber: "",
                              serviceId: s.id,
                            },
                          ],
                        });
                      }}
                    >
                      {tr("addVaccination")}
                    </Button>
                    <Button
                      className="ml-2 mt-4"
                      variant="outline"
                      onClick={() => setSection("checkout")}
                    >
                      {tr("continueToCheckout")}
                    </Button>
                  </section>
                  <section
                    hidden={!entry.started || section !== "checkout"}
                    aria-label={tr("paymentAndReceipt")}
                    className="rounded-xl border bg-background p-4 sm:p-5"
                  >
                    <h2 className="text-xl font-semibold">
                      {tr("paymentAndReceipt")}
                    </h2>
                    {!entry.submission && (
                      <>
                        <label className="my-3 block">
                          {tr("paymentReceived")}
                          <select
                            className={control}
                            disabled={locked}
                            value={entry.draft.payment?.method ?? "none"}
                            onChange={(e) =>
                              changeDraft({
                                payment:
                                  e.target.value === "none"
                                    ? null
                                    : {
                                        method: e.target.value as
                                          | "cash"
                                          | "check",
                                        amount: (
                                          (totals?.totalCents ?? 0) / 100
                                        ).toFixed(2),
                                        receivedAt: new Date().toISOString(),
                                        reference: "",
                                      },
                              })
                            }
                          >
                            <option value="none">
                              {tr("noPaymentItemizedBill")}
                            </option>
                            <option value="cash">{tr("cash")}</option>
                            <option value="check">{tr("check")}</option>
                          </select>
                        </label>
                        {entry.draft.payment && (
                          <>
                            <label>
                              {tr("amountReceived")}
                              <input
                                className={control}
                                disabled={locked}
                                inputMode="decimal"
                                defaultValue={entry.draft.payment.amount}
                                key={`${entry.packet.id}:${entry.draft.payment.method}`}
                                onBlur={(e) => {
                                  const n = Number(e.target.value);
                                  if (
                                    Number.isFinite(n) &&
                                    n > 0 &&
                                    Math.round(n * 100) <=
                                      (totals?.totalCents ?? 0)
                                  ) {
                                    changeDraft({
                                      payment: {
                                        ...entry.draft.payment!,
                                        amount: n.toFixed(2),
                                      },
                                    });
                                  } else {
                                    e.target.value =
                                      entry.draft.payment!.amount;
                                    setError(
                                      tr("enterAPositivePaymentNoGreaterThan"),
                                    );
                                  }
                                }}
                              />
                            </label>
                            <label className="mt-3 block">
                              {tr("checkReferenceOptional")}
                              <input
                                className={control}
                                disabled={locked}
                                maxLength={100}
                                value={entry.draft.payment.reference}
                                onChange={(e) =>
                                  changeDraft({
                                    payment: {
                                      ...entry.draft.payment!,
                                      reference: e.target.value,
                                    },
                                  })
                                }
                              />
                            </label>
                          </>
                        )}
                      </>
                    )}
                    <div className="my-4 rounded-lg bg-surface p-4 text-sm">
                      <h3 className="mb-2 font-semibold">{tr("reviewThisVisit")}</h3>
                      {totals?.lines.map((line) => (
                        <p key={line.id} className="flex justify-between gap-4">
                          <span>
                            {line.name} × {line.quantity}
                          </span>
                          <span>{dollars(line.lineTotalCents)}</span>
                        </p>
                      ))}
                      <p className="mt-2 flex justify-between border-t pt-2">
                        <span>{tr("tax2")}</span>
                        <span>{dollars(totals?.taxCents ?? 0)}</span>
                      </p>
                      <p className="flex justify-between font-semibold">
                        <span>{tr("total")}</span>
                        <span>{dollars(totals?.totalCents ?? 0)}</span>
                      </p>
                      {entry.submission && (
                        <p className="mt-3">
                          {entry.draft.payment
                            ? tr("receivedBy", { value: String(dollars(Math.round(Number(entry.draft.payment.amount) * 100))), method: String(entry.draft.payment.method), value3: String(entry.draft.payment.reference ? ` · ${entry.draft.payment.reference}` : "") })
                            : tr("noPaymentReceived")}
                        </p>
                      )}
                      <p className="mt-3 text-muted-foreground">
                        {entry.draft.vaccinations.length} {tr("vaccinationRecords")}{" "}
                        {entry.result
                          ? tr("syncedToClinic")
                          : entry.submission
                            ? tr("receiptIssuedAwaitingSync")
                            : tr("notYetIssued")}
                      </p>
                    </div>
                    <p className="my-3">
                      {tr.rich("visitBalance", {
                        strong: (chunks) => <strong>{chunks}</strong>,
                        balance: dollars(totals?.balanceCents ?? 0),
                      })}
                    </p>
                    {!entry.submission ? (
                      <>
                        <p className="my-3 text-sm">
                          {tr("reviewTheDetailsBeforeIssuingIssuingSaves")}
                        </p>
                        <Button
                          disabled={
                            locked || dirty || !entry.draft.charges.length
                          }
                          onClick={() => void run(seal)}
                        >
                          {tr("issueFieldReceipt")}
                        </Button>
                      </>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        <Button
                          variant="outline"
                          disabled={busy || dirty || storageFailed}
                          onClick={() => window.print()}
                        >
                          {tr("printReceiptSavePDF")}
                        </Button>
                        {!entry.result && (
                          <Button
                            disabled={!online || busy || dirty || storageFailed}
                            onClick={() => void run(() => sync(entry))}
                          >
                            {tr("synchronizeVisit")}
                          </Button>
                        )}
                        {entry.result && (
                          <a
                            className="rounded-md border p-2 underline"
                            href={`/encounters/${entry.result.appointmentId}`}
                            target="_blank"
                            rel="noreferrer"
                          >
                            {tr("reviewAndSignOnline")}
                          </a>
                        )}
                      </div>
                    )}
                    {entry.result && (
                      <Button
                        className="mt-3"
                        variant="outline"
                        disabled={busy || dirty}
                        onClick={() =>
                          void run(async () => {
                            await commit({
                              ...current.current!,
                              entries: current.current!.entries.filter(
                                (e) => e.packet.id !== entry.packet.id,
                              ),
                            });
                            setSelected(null);
                          })
                        }
                      >
                        {tr("removeSynchronizedDeviceCopy")}
                      </Button>
                    )}
                  </section>
                  {entry.submission &&
                    createPortal(<FieldReceipt entry={entry} />, document.body)}
                </article>
              ) : (
                <p className="p-5">{tr("prepareOrSelectAVisitToBegin")}</p>
              )}
            </div>
          </>
        )}
      </main>
    </FieldShell>
  );
}

function FieldReceipt({ entry }: { entry: FieldEntry }) {
  const tr = useTranslations("offlineFieldApp");
  const { packet, visit } = entry.submission!;
  const total = validateFieldSubmission(entry.submission!);
  return (
    <section id="field-receipt" className="hidden">
      <h1 className="text-2xl font-bold">{packet.practice.name}</h1>
      <p>
        {[packet.practice.address, packet.practice.phone]
          .filter(Boolean)
          .join(" · ")}
      </p>
      <h2 className="my-4 text-xl">
        {visit.payment ? tr("paymentReceipt") : tr("itemizedBill")}
      </h2>
      <p>{tr("fieldReference")} {packet.id}</p>
      <p>
        {tr("issued")}{" "}
        {new Date(visit.issuedAt).toLocaleString("en-US", {
          timeZone: packet.practice.timezone,
        })}{" "}
        ({packet.practice.timezone})
      </p>
      <p>
        {packet.client.name} {tr("patient2")} {packet.patient.name}
      </p>
      <table className="my-5 w-full text-left">
        <thead>
          <tr>
            <th>{tr("service")}</th>
            <th>{tr("quantity")}</th>
            <th>{tr("amount")}</th>
          </tr>
        </thead>
        <tbody>
          {total.lines.map((l) => (
            <tr key={l.id}>
              <td>{l.name}</td>
              <td>{l.quantity}</td>
              <td>{dollars(l.lineTotalCents)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>{tr("subtotal")} {dollars(total.subtotalCents)}</p>
      <p>{tr("tax2")} {dollars(total.taxCents)}</p>
      <p>{tr("total")} {dollars(total.totalCents)}</p>
      <p>
        {tr("received")} {dollars(total.paidCents)}{" "}
        {visit.payment ? tr("by", { method: String(visit.payment.method) }) : ""}
      </p>
      <p>{tr("remainingForThisVisit")} {dollars(total.balanceCents)}</p>
      <p className="mt-5 text-sm">
        {tr("recordedInTheFieldClinicSynchronizationWas")}
      </p>
    </section>
  );
}
