import { db, type EditableRecord } from '../../data/db';
import { baseFields, nowIso } from '../../data/ids';
import type { AnswerScore, Analysis, Difficulty, Question } from '../../engines/interview/types';
import type { AiAssessment } from './ai';

export interface AnswerRecord {
  qid: string;
  text: string;
  skipped?: boolean;
  followUp?: string;
  followUpAnswer?: string;
  score: AnswerScore | null;
  ai?: AiAssessment;
  seconds: number;
}

export interface InterviewSession extends EditableRecord {
  kind: 'interview';
  title: string;
  company: string;
  difficulty: Difficulty;
  mode: 'offline' | 'ai';
  postText: string;
  analysis: Analysis;
  questions: Question[];
  answers: AnswerRecord[];
  status: 'in-progress' | 'done';
  feedbackEach: boolean;
  seed: number;
}

export interface NewSession {
  title: string;
  company: string;
  difficulty: Difficulty;
  mode: 'offline' | 'ai';
  postText: string;
  analysis: Analysis;
  questions: Question[];
  feedbackEach: boolean;
  seed: number;
}

export async function createSession(profileId: string, s: NewSession): Promise<string> {
  const rec = { ...(await baseFields(profileId)), kind: 'interview' as const, answers: [], status: 'in-progress' as const, ...s };
  await db.interviews.add(rec);
  return rec.id;
}

export async function getSession(id: string): Promise<InterviewSession | undefined> {
  const r = await db.interviews.get(id);
  return r && !r.deleted ? (r as InterviewSession) : undefined;
}

export async function saveSession(s: InterviewSession): Promise<void> {
  await db.interviews.put({ ...s, updatedAt: nowIso() });
}

export async function listSessions(profileId: string): Promise<InterviewSession[]> {
  const rows = (await db.interviews.where('profileId').equals(profileId).toArray()) as InterviewSession[];
  return rows.filter((r) => !r.deleted).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function deleteSession(s: InterviewSession): Promise<void> {
  await db.interviews.put({ ...s, deleted: true, postText: '', answers: [], updatedAt: nowIso() });
}
