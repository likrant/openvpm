import type { useAssistantPanel } from "./use-assistant-panel";

export function ChatHistory({ model }: { model: ReturnType<typeof useAssistantPanel> }) {
  const { t, showChat, reviewActive, showHistory, chatList, deleteChat, prepare, recorder, removeChat } =
    model;

  return (
    <>
      {showHistory && (
        <div className="max-h-44 overflow-y-auto border-b p-2 text-sm">
          <p>{t("chatRetention")}</p>
          {chatList.isLoading && <p>{t("regLoading")}</p>}
          {chatList.error && <p role="alert">{t("requestError")}</p>}
          {chatList.data?.map((item) => (
            <div key={item.id} className="flex gap-2 py-1">
              <button
                type="button"
                className="min-w-0 flex-1 truncate text-left underline disabled:opacity-50"
                disabled={reviewActive || recorder.busy || prepare.isPending}
                onClick={() => showChat(item.id)}
              >
                {item.title || t("documentSent")}
              </button>
              <button
                type="button"
                className="underline disabled:opacity-50"
                disabled={deleteChat.isPending || reviewActive || recorder.busy || prepare.isPending}
                onClick={() => void removeChat(item.id)}
              >
                {t("remove")}
              </button>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
