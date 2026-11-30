export type Difficulty = 'easy' | 'medium' | 'hard';
export type Category = 'technical' | 'behavioural' | 'situational' | 'safety' | 'motivation' | 'closing' | 'role';

export interface KeyPoint {
  label: string;
  /** Any of these words or phrases (lower case) counts as covering the point. */
  any: string[];
}

export interface Question {
  id: string;
  category: Category;
  difficulty: Difficulty;
  skills: string[];
  text: string;
  keyPoints: KeyPoint[];
  model: string;
  followUp?: string;
  /** Where it came from: the reviewed bank, built from the job post, or written by AI. */
  source?: 'bank' | 'post' | 'ai';
}

export interface Skill {
  id: string;
  label: string;
  keywords: string[];
}

export interface Bank {
  version: string;
  skills: Skill[];
  questions: Question[];
}

export interface Analysis {
  title: string;
  company: string;
  /** Skills found, strongest first, with the words that matched. */
  skills: { id: string; label: string; hits: string[]; score: number }[];
  years: number | null;
  level: 'entry' | 'mid' | 'senior';
  suggested: Difficulty;
  /** Working conditions the HR interviewer can ask about. */
  conditions: string[];
  /** Requirement or duty lines picked out of the post. */
  requirements: string[];
  wordCount: number;
}

export interface AnswerScore {
  score: number;
  band: 'strong' | 'good' | 'work';
  covered: string[];
  missed: string[];
  notes: string[];
}
