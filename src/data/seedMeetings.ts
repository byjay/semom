import type {
  CompanyTodoItem,
  DirectoryContact,
  EmailDispatchRecord,
  MeetingMemo,
  ProjectScheduleItem,
} from '../types/meeting.ts';

// Initial store starts empty so no user-specific data is ever hardcoded.
export const INITIAL_DIRECTORY_CONTACTS: DirectoryContact[] = [];

export const INITIAL_SEED_MEETINGS: MeetingMemo[] = [];

export const INITIAL_EMAIL_LOGS: EmailDispatchRecord[] = [];

export const INITIAL_PROJECT_SCHEDULES: ProjectScheduleItem[] = [];

export const INITIAL_COMPANY_TODOS: CompanyTodoItem[] = [];
