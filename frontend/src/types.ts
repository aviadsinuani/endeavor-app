export interface TodoNode {
  id: number;
  parent_id: number | null;
  title: string;
  is_list: boolean;
  is_completed: boolean;
  due_date: string | null;
  position: number;
  total_tasks: number;
  completed_tasks: number;
  child_count: number;
  completion_percent: number;
}

export interface BreadcrumbItem {
  id: number;
  title: string;
}

export interface TodoViewResponse {
  current: TodoNode | null;
  breadcrumbs: BreadcrumbItem[];
  items: TodoNode[];
}

export interface CalendarStatus {
  configured: boolean;
  authenticated: boolean;
  calendar_id: string;
  auth_mode: "web" | "local";
  auth_start_url: string | null;
  account_email: string | null;
  message: string;
}

export interface CalendarEvent {
  id: string;
  summary: string;
  description?: string | null;
  location?: string | null;
  start: string;
  end: string;
  all_day: boolean;
  html_link?: string | null;
}

export interface CalendarEventInput {
  summary: string;
  description?: string;
  location?: string;
  start: string;
  end: string;
  all_day: boolean;
}

export interface User {
  id: number;
  email: string;
  display_name: string;
  timezone: string;
  created_at: string;
}

export interface AuthMeResponse {
  authenticated: boolean;
  invite_required: boolean;
  user: User | null;
}
