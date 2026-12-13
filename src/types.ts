import type { Timestamp } from 'firebase/firestore';

export type Gender = 'male' | 'female';
export type RoomStatus = 'wait' | 'live' | 'end';

export interface UserProfile {
  uid: string;
  nickname: string;
  birthYear: number;
  gender: Gender;
  bio: string;
  height: number;
  job: string;
  region: string;
  salary: string;
  childrenPreference: string;
  avatarIndex: number;
  photoUrl?: string;
  participatedCount: number;
  matchedCount: number;
  dailyJoinDate: string;
  dailyJoinCount: number;
  blockedUntil: number;
  blockReason: string;
  blockedByName?: string;
  blockedByUid?: string;
  lastReportId?: string;
  pendingRoundRoomId?: string;
  pendingRoundNumber?: number;
  pendingRoundEndTime?: number;
  pendingRoundMessaged?: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface UserReport {
  id: string;
  roomId: string;
  reporterUid: string;
  reporterName: string;
  targetUid: string;
  targetName: string;
  reason: string;
  blockedUntil: number;
  status: 'active' | 'resolved';
  createdAt?: Timestamp;
}

export interface Room {
  id: string;
  title: string;
  startTime: number;
  endTime: number;
  minBirthYear: number;
  maxBirthYear: number;
  allowedBirthYears: number[];
  roundMinutes: number;
  status: RoomStatus;
  maleCount: number;
  femaleCount: number;
  isAutoScheduled: boolean;
  createdBy: string;
  createdAt?: Timestamp;
}

export interface RoomParticipant {
  uid: string;
  nickname: string;
  birthYear: number;
  gender: Gender;
  avatarIndex: number;
  photoUrl?: string;
  joinedAt: number;
}

export interface RoundPair {
  pairId: string;
  roomId: string;
  roundNumber: number;
  maleId: string;
  femaleId: string;
  maleMessaged: boolean;
  femaleMessaged: boolean;
  createdAt?: Timestamp;
}

export interface PairMessage {
  id: string;
  senderId: string;
  senderName: string;
  text: string;
  createdAt?: Timestamp;
}

export interface CrushSelection {
  userId: string;
  roomId: string;
  targetIds: string[];
  updatedAt?: Timestamp;
}

export const SALARY_OPTIONS = [
  '3,000만원 미만',
  '3,000만 ~ 5,000만원',
  '5,000만 ~ 7,000만원',
  '7,000만 ~ 1억원',
  '1억원 이상',
  '비공개',
] as const;

export const CHILDREN_OPTIONS = [
  '자녀 희망',
  '서로 상의 후 결정',
  '딩크(자녀 비희망)',
] as const;

export const REGION_OPTIONS = [
  '서울',
  '경기',
  '인천',
  '부산',
  '대구',
  '대전',
  '광주',
  '울산',
  '세종',
  '강원/충청/전라/경상/제주',
] as const;
