import type { Gender, Room, RoomParticipant, RoomStatus } from '../types';

export interface AgeBandSpec {
  id: '1988-2000' | '1990-1994' | '1990-1996' | '1992-1998' | '1996-2000';
  label: string;
  minBirthYear: number;
  maxBirthYear: number;
}

export const AGE_BANDS: readonly AgeBandSpec[] = [
  { id: '1988-2000', label: '88~00년생', minBirthYear: 1988, maxBirthYear: 2000 },
  { id: '1990-1994', label: '90~94년생', minBirthYear: 1990, maxBirthYear: 1994 },
  { id: '1990-1996', label: '90~96년생', minBirthYear: 1990, maxBirthYear: 1996 },
  { id: '1992-1998', label: '92~98년생', minBirthYear: 1992, maxBirthYear: 1998 },
  { id: '1996-2000', label: '96~00년생', minBirthYear: 1996, maxBirthYear: 2000 },
];

export function buildAllowedBirthYears(minYear: number, maxYear: number): number[] {
  const years: number[] = [];
  for (let y = minYear; y <= maxYear; y++) {
    years.push(y);
  }
  return years;
}

/**
 * Returns YYYY-MM-DD string in Asia/Seoul (KST) for daily 5-room participation cap.
 */
export function getKstDateString(ms: number = Date.now()): string {
  const kstMs = ms + 9 * 60 * 60 * 1000;
  const d = new Date(kstMs);
  const year = d.getUTCFullYear();
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export interface ScheduledRoomBlueprint {
  id: string;
  title: string;
  startTime: number;
  endTime: number;
  minBirthYear: number;
  maxBirthYear: number;
  allowedBirthYears: number[];
  roundMinutes: number;
  status: RoomStatus;
}

/**
 * Computes deterministic hourly rooms for the current hour and 1 hour ahead across all age bands.
 * At HH:00, both HH:00 (live) and (HH+1):00 (wait, 1 hour ahead) are present.
 */
export function getHourlyScheduledBlueprints(nowMs: number = Date.now()): ScheduledRoomBlueprint[] {
  const currentHourDate = new Date(nowMs);
  currentHourDate.setMinutes(0, 0, 0);
  const currentHourStart = currentHourDate.getTime();

  const slots = [currentHourStart, currentHourStart + 60 * 60 * 1000];
  const results: ScheduledRoomBlueprint[] = [];

  for (const slotStart of slots) {
    const slotEnd = slotStart + 60 * 60 * 1000;
    const d = new Date(slotStart);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const slotKey = `${yyyy}${mm}${dd}${hh}`;

    const isLive = nowMs >= slotStart && nowMs < slotEnd;
    const status: RoomStatus = nowMs >= slotEnd ? 'end' : isLive ? 'live' : 'wait';

    for (const band of AGE_BANDS) {
      results.push({
        id: `auto-${slotKey}-${band.id}`,
        title: `${hh}시 정각 ${band.label} 로테이션 라운지`,
        startTime: slotStart,
        endTime: slotEnd,
        minBirthYear: band.minBirthYear,
        maxBirthYear: band.maxBirthYear,
        allowedBirthYears: buildAllowedBirthYears(band.minBirthYear, band.maxBirthYear),
        roundMinutes: 5,
        status,
      });
    }
  }

  return results;
}

export function formatAgeFromBirthYear(birthYear: number, nowMs: number = Date.now()): number {
  const currentYear = new Date(nowMs).getFullYear();
  return Math.max(18, currentYear - birthYear);
}

/**
 * Total unique 1:1 rotation rounds needed so every participant meets
 * every opposite-gender participant exactly once (0 repeats).
 */
export function getMaxRotationRounds(maleCount: number, femaleCount: number): number {
  if (maleCount <= 0 || femaleCount <= 0) return 0;
  return Math.max(maleCount, femaleCount);
}

/**
 * Returns the actual end timestamp of the room:
 * if maleCount > 0 and femaleCount > 0, the room ends as soon as all max(M, F)
 * unique rounds finish, even if scheduled room.endTime is later.
 */
export function getRoomRotationEndTime(
  room: Room,
  overrideCounts?: { maleCount: number; femaleCount: number }
): number {
  const m = overrideCounts ? overrideCounts.maleCount : room.maleCount;
  const f = overrideCounts ? overrideCounts.femaleCount : room.femaleCount;
  if (m <= 0 || f <= 0) return room.endTime;
  const maxRounds = Math.max(m, f);
  const roundMs = Math.max(1, room.roundMinutes) * 60 * 1000;
  return Math.min(room.endTime, room.startTime + maxRounds * roundMs);
}

/**
 * Computes effective room status from real-time clock, respecting admin early-end ('end')
 * and automatic completion once all participants finish one full rotation.
 */
export function getEffectiveRoomStatus(
  room: Room,
  nowMs: number = Date.now(),
  overrideCounts?: { maleCount: number; femaleCount: number }
): RoomStatus {
  const actualEndTime = getRoomRotationEndTime(room, overrideCounts);
  if (room.status === 'end' || nowMs >= actualEndTime) {
    return 'end';
  }
  if (nowMs >= room.startTime && nowMs < actualEndTime) {
    return 'live';
  }
  return room.status === 'live' ? 'live' : 'wait';
}

/**
 * +1 Gender Balance Enforcement:
 * Initially each gender can reach up to 2 (so when M=1, F=0..2 and M can accept 1 more up to 2).
 * Once M=2 and F=0, M is blocked until F increases; generally maxAllowed = max(2, otherCount + 1).
 */
export function computeGenderQuota(
  myGender: Gender,
  maleCount: number,
  femaleCount: number
): { canJoin: boolean; maxAllowed: number; currentCount: number; otherCount: number } {
  const currentCount = myGender === 'male' ? maleCount : femaleCount;
  const otherCount = myGender === 'male' ? femaleCount : maleCount;
  const maxAllowed = Math.max(2, otherCount + 1);
  return {
    canJoin: currentCount < maxAllowed,
    maxAllowed,
    currentCount,
    otherCount,
  };
}

export interface PairingResult {
  partner: RoomParticipant | null;
  pairId: string | null;
  maleId: string | null;
  femaleId: string | null;
  isResting: boolean;
}

export interface RoundPairEntry {
  pairId: string;
  male: RoomParticipant;
  female: RoomParticipant;
}

export interface RoundScheduleSnapshot {
  pairs: RoundPairEntry[];
  resting: RoomParticipant[];
}

/**
 * Zero-repeat deterministic Round-Robin 1:1 pairing for a given round number.
 * For M males and F females, N = max(M, F) rounds guarantee every male meets
 * every female exactly once. Rounds > N return empty pairs (rotation complete).
 */
export function computeAllPairsForRound(
  participants: RoomParticipant[],
  roundNumber: number
): RoundScheduleSnapshot {
  const males = participants
    .filter((p) => p.gender === 'male')
    .sort((a, b) => a.joinedAt - b.joinedAt || a.uid.localeCompare(b.uid));
  const females = participants
    .filter((p) => p.gender === 'female')
    .sort((a, b) => a.joinedAt - b.joinedAt || a.uid.localeCompare(b.uid));

  const M = males.length;
  const F = females.length;

  if (M === 0 || F === 0 || roundNumber < 1) {
    return { pairs: [], resting: [...males, ...females] };
  }

  const maxRounds = Math.max(M, F);
  if (roundNumber > maxRounds) {
    return { pairs: [], resting: [] };
  }

  const pairedMaleIndices = new Set<number>();
  const pairedFemaleIndices = new Set<number>();
  const pairs: RoundPairEntry[] = [];

  for (let i = 0; i < M; i++) {
    const j = (i + (roundNumber - 1)) % maxRounds;
    if (j < F) {
      pairs.push({
        pairId: `${males[i].uid}_${females[j].uid}`,
        male: males[i],
        female: females[j],
      });
      pairedMaleIndices.add(i);
      pairedFemaleIndices.add(j);
    }
  }

  const resting: RoomParticipant[] = [
    ...males.filter((_, i) => !pairedMaleIndices.has(i)),
    ...females.filter((_, j) => !pairedFemaleIndices.has(j)),
  ];

  return { pairs, resting };
}

/**
 * Deterministic Round-Robin 1:1 pairing for a given round number.
 * All clients in the room compute the exact same pairing from sorted participant lists.
 */
export function computeRoundPairing(
  participants: RoomParticipant[],
  roundNumber: number,
  myUid: string
): PairingResult {
  const { pairs } = computeAllPairsForRound(participants, roundNumber);
  for (const pair of pairs) {
    if (pair.male.uid === myUid) {
      return {
        partner: pair.female,
        pairId: pair.pairId,
        maleId: pair.male.uid,
        femaleId: pair.female.uid,
        isResting: false,
      };
    }
    if (pair.female.uid === myUid) {
      return {
        partner: pair.male,
        pairId: pair.pairId,
        maleId: pair.male.uid,
        femaleId: pair.female.uid,
        isResting: false,
      };
    }
  }
  return { partner: null, pairId: null, maleId: null, femaleId: null, isResting: true };
}

/**
 * Lists all distinct partners a user was paired with from round 1 up to maxRound.
 */
export function computeAllSessionPartners(
  participants: RoomParticipant[],
  maxRound: number,
  myUid: string
): RoomParticipant[] {
  const seen = new Map<string, RoomParticipant>();
  for (let r = 1; r <= maxRound; r++) {
    const res = computeRoundPairing(participants, r, myUid);
    if (res.partner && !seen.has(res.partner.uid)) {
      seen.set(res.partner.uid, res.partner);
    }
  }
  return Array.from(seen.values());
}

/**
 * Derives an immutable nickname from the user's Google account displayName (2..24 chars).
 */
export function deriveGoogleNickname(
  displayName?: string | null,
  email?: string | null,
  uid?: string
): string {
  const cleaned = (displayName || '').trim().replace(/\s+/g, ' ');
  if (cleaned.length >= 2) {
    return cleaned.slice(0, 24);
  }
  if (cleaned.length === 1) {
    return `${cleaned}님`;
  }
  const emailLocal = (email || '').split('@')[0].trim().replace(/\s+/g, '');
  if (emailLocal.length >= 2) {
    return emailLocal.slice(0, 24);
  }
  return `회원_${(uid || '0000').slice(0, 4)}`;
}

/**
 * Formats remaining milliseconds as HH:MM (e.g. 11:59) for 12-hour report blocks.
 */
export function formatRemainingHHMM(ms: number): string {
  const safeMs = Math.max(0, ms);
  const totalMinutes = Math.ceil(safeMs / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
}
