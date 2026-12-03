import {
  FileText,
  GraduationCap,
  BookOpen,
  PlayCircle,
  Layers,
  Clock,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import type { TaskStatus, TaskType } from '../types';

export interface TaskVisualTheme {
  label: string;
  hex: string;
  iconBgClass: string;
  iconTextClass: string;
  borderAccentClass: string;
  Icon: typeof FileText;
}

export const TASK_TYPE_VISUALS: Record<TaskType, TaskVisualTheme> = {
  quiz: {
    label: 'Quiz / Exam',
    hex: '#B5656A',
    iconBgClass: 'bg-[#B5656A]/12 dark:bg-[#CA7B80]/15',
    iconTextClass: 'text-[#B5656A] dark:text-[#CA7B80]',
    borderAccentClass: 'border-[#B5656A]/30',
    Icon: GraduationCap,
  },
  assignment: {
    label: 'Assignment',
    hex: '#3F7D7A',
    iconBgClass: 'bg-[#3F7D7A]/12 dark:bg-[#529995]/15',
    iconTextClass: 'text-[#3F7D7A] dark:text-[#529995]',
    borderAccentClass: 'border-[#3F7D7A]/30',
    Icon: FileText,
  },
  course: {
    label: 'Course',
    hex: '#475569',
    iconBgClass: 'bg-[#475569]/12 dark:bg-[#94A3B8]/15',
    iconTextClass: 'text-[#475569] dark:text-[#94A3B8]',
    borderAccentClass: 'border-[#475569]/30',
    Icon: BookOpen,
  },
  lecture: {
    label: 'Lecture',
    hex: '#5B8C6A',
    iconBgClass: 'bg-[#5B8C6A]/12 dark:bg-[#6FA37E]/15',
    iconTextClass: 'text-[#5B8C6A] dark:text-[#6FA37E]',
    borderAccentClass: 'border-[#5B8C6A]/30',
    Icon: PlayCircle,
  },
  custom: {
    label: 'Custom',
    hex: '#C9A227',
    iconBgClass: 'bg-[#C9A227]/12 dark:bg-[#D9B443]/15',
    iconTextClass: 'text-[#C9A227] dark:text-[#D9B443]',
    borderAccentClass: 'border-[#C9A227]/30',
    Icon: Layers,
  },
};

export const TASK_STATUS_VISUALS: Record<
  TaskStatus,
  { label: string; textClass: string; Icon: typeof Clock }
> = {
  done: {
    label: 'Done',
    textClass: 'text-[#5B8C6A] dark:text-[#6FA37E]',
    Icon: CheckCircle2,
  },
  pending: {
    label: 'Pending',
    textClass: 'text-[#C9A227] dark:text-[#D9B443]',
    Icon: Clock,
  },
  missed: {
    label: 'Missed',
    textClass: 'text-[#B5656A] dark:text-[#CA7B80]',
    Icon: AlertTriangle,
  },
};
