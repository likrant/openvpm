import type messages from "@/messages/en.json";
import {
  LayoutDashboard,
  WifiOff,
  PawPrint,
  Users,
  Calendar,
  FileText,
  Receipt,
  Package,
  MessageSquare,
  Syringe,
  BellRing,
  ClipboardList,
  BarChart3,
  Settings,
  ShieldAlert,
  Bot,
  FlaskConical,
  Archive,
  NotebookPen,
  ClipboardCheck,
} from "lucide-react";
import { SCRIBE_PATH } from "./scribe/availability";

export type UserRole =
  | "admin"
  | "veterinarian"
  | "technician"
  | "front_desk"
  | "viewer";

const allRoles: UserRole[] = [
  "admin",
  "veterinarian",
  "technician",
  "front_desk",
  "viewer",
];

export function isUserRole(role?: string | null): role is UserRole {
  return allRoles.includes(role as UserRole);
}

const baseItems: {
  href: string;
  label: keyof typeof messages.sidebar.labels;
  icon: React.ElementType;
  roles: UserRole[];
}[] = [
  { href: "/", label: "dashboard", icon: LayoutDashboard, roles: allRoles },
  { href: "/patients", label: "patients", icon: PawPrint, roles: allRoles },
  { href: "/clients", label: "clients", icon: Users, roles: allRoles },
  { href: "/schedule", label: "schedule", icon: Calendar, roles: allRoles },
  { href: "/records", label: "records", icon: FileText, roles: allRoles },
  {
    href: "/lab-results",
    label: "labInbox",
    icon: FlaskConical,
    roles: ["admin", "veterinarian", "technician", "front_desk", "viewer"],
  },
  { href: "/billing", label: "billing", icon: Receipt, roles: allRoles },
  { href: "/inventory", label: "inventory", icon: Package, roles: allRoles },
  { href: "/inbox", label: "inbox", icon: MessageSquare, roles: allRoles },
  {
    href: "/recalls",
    label: "recalls",
    icon: Syringe,
    roles: ["admin", "veterinarian", "front_desk"],
  },
  {
    href: "/care-reminders",
    label: "reminders",
    icon: BellRing,
    roles: allRoles,
  },
  {
    href: "/forms",
    label: "forms",
    icon: ClipboardCheck,
    roles: ["admin", "veterinarian", "technician", "front_desk"],
  },
  {
    href: "/migration-archive",
    label: "history",
    icon: Archive,
    roles: allRoles,
  },
  {
    href: "/whiteboard",
    label: "whiteboard",
    icon: ClipboardList,
    roles: allRoles,
  },
  {
    href: "/agent",
    label: "agent",
    icon: Bot,
    roles: ["admin", "veterinarian"],
  },
  {
    href: "/controlled-substances",
    label: "controlled",
    icon: ShieldAlert,
    roles: ["admin", "veterinarian"],
  },
  {
    href: "/reports",
    label: "reports",
    icon: BarChart3,
    roles: ["admin", "veterinarian"],
  },
  { href: "/settings", label: "settings", icon: Settings, roles: ["admin"] },
];

export const CORE_PATHS = [
  "/",
  "/schedule",
  "/patients",
  "/clients",
  "/billing",
  "/inbox",
];
type NavigationEntry = (typeof baseItems)[number] & {
  description: keyof typeof messages.sidebar.descriptions | "";
};
export type NavigationItem = Omit<NavigationEntry, "label" | "description"> & {
  label: string;
  description: string;
};
const descriptions: Record<string, NavigationEntry["description"]> = {
  "/records": "records",
  "/lab-results": "labInbox",
  "/inventory": "inventory",
  "/recalls": "recalls",
  "/care-reminders": "reminders",
  "/forms": "forms",
  "/migration-archive": "history",
  "/whiteboard": "whiteboard",
  "/agent": "agent",
  "/controlled-substances": "controlled",
  "/reports": "reports",
};
const fieldItem: NavigationEntry = {
  href: "/offline/field.html",
  label: "field",
  icon: WifiOff,
  roles: ["admin"],
  description: "field",
};
/**
 * Optional tool: listed once a clinic has turned Scribe on, and before that
 * for its administrators so they can find the switch.
 */
const scribeItem: NavigationEntry = {
  href: SCRIBE_PATH,
  label: "scribe",
  icon: NotebookPen,
  roles: ["admin", "veterinarian"],
  description: "scribe",
};
const optionalItems = [fieldItem, scribeItem];
export const TOOL_PATHS = [
  ...baseItems
    .filter(
      (item) => !CORE_PATHS.includes(item.href) && item.href !== "/settings",
    )
    .map((item) => item.href),
  ...optionalItems.map((item) => item.href),
];
export function availableNavigation(
  role: string | null | undefined,
  fieldEnabled = false,
  scribeEnabled = false,
): NavigationEntry[] {
  if (!isUserRole(role)) return [];
  return [
    ...baseItems,
    ...(fieldEnabled ? [fieldItem] : []),
    ...(scribeEnabled ? [scribeItem] : []),
  ]
    .filter((item) => item.roles.includes(role))
    .map((item) => ({
      ...item,
      description:
        descriptions[item.href] ??
        optionalItems.find((optional) => optional.href === item.href)
          ?.description ??
        "",
    }));
}
export function isNavigationActive(href: string, pathname: string) {
  return href === "/"
    ? pathname === "/"
    : pathname === href ||
        pathname.startsWith(`${href}/`) ||
        (href === "/lab-results" && pathname.startsWith("/lab-reports"));
}
