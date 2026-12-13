import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  increment,
} from 'firebase/firestore';
import {
  Award,
  Bot,
  Clock,
  FastForward,
  FlaskConical,
  Heart,
  Lock,
  MessageSquare,
  RotateCcw,
  Send,
  ShieldAlert,
  Timer,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type { Gender, PairMessage, Room, RoomParticipant, UserProfile } from '../types';
import { getUserAvatarUrl, resolveUserPhotoUrl } from '../utils/avatars';
import {
  createBotPresetRoster,
  createNextSingleBot,
  getBotReplyToHuman,
  getDialogueTurn,
  isBotUid,
  type SimulatedMessage,
} from '../utils/botSimulator';
import {
  computeAllPairsForRound,
  computeAllSessionPartners,
  computeGenderQuota,
  computeRoundPairing,
  formatAgeFromBirthYear,
  getEffectiveRoomStatus,
  getMaxRotationRounds,
  getRoomRotationEndTime,
} from '../utils/rotation';

import { Flag } from 'lucide-react';

interface ActiveRoomViewProps {
  room: Room;
  user: UserProfile;
  isAdmin?: boolean;
  isLocalAdminPreview?: boolean;
  testBotState?: {
    participants: RoomParticipant[];
    profiles: Record<string, UserProfile>;
  };
  reportedUids?: string[];
  onSyncTestRoomBots?: (
    roomId: string,
    participants: RoomParticipant[],
    profiles: Record<string, UserProfile>
  ) => void;
  onReportUser?: (target: {
    uid: string;
    nickname: string;
    roomId: string;
    reason: string;
  }) => Promise<void>;
  onDeleteRoom?: (roomId: string) => Promise<void>;
  onExit: () => void;
  onSelectUser: (uid: string) => void;
  onPenalizeInactivity: (reason: string) => Promise<void>;
  onNotify: (msg: string) => void;
}

function formatMMSS(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatMatchBanner(
  nicknameA: string,
  birthYearA: number,
  nicknameB: string,
  birthYearB: number
): string {
  const ageA = formatAgeFromBirthYear(birthYearA);
  const ageB = formatAgeFromBirthYear(birthYearB);
  return `${nicknameA}(${ageA}세)님과 ${nicknameB}(${ageB}세)님이 매칭하였습니다.`;
}

export function ActiveRoomView({
  room,
  user,
  isAdmin = false,
  isLocalAdminPreview = false,
  testBotState,
  reportedUids = [],
  onSyncTestRoomBots,
  onReportUser,
  onDeleteRoom,
  onExit,
  onSelectUser,
  onPenalizeInactivity,
  onNotify,
}: ActiveRoomViewProps) {
  const isTestRoom = room.id.startsWith('test-');
  const useLocalSimulation = isTestRoom || isLocalAdminPreview;

  const [liveRoom, setLiveRoom] = useState<Room>(room);
  const [firestoreParticipants, setFirestoreParticipants] = useState<RoomParticipant[]>([]);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [reportingTarget, setReportingTarget] = useState<{ uid: string; nickname: string } | null>(null);
  const [reportReason, setReportReason] = useState('비매너 언행 / 불쾌한 대화');
  const [submittingReport, setSubmittingReport] = useState(false);

  // Test-room simulation states
  const [botParticipants, setBotParticipants] = useState<RoomParticipant[]>(() => {
    if (testBotState) return testBotState.participants;
    if (isTestRoom) {
      return createBotPresetRoster('3x3', room.minBirthYear, room.maxBirthYear).participants;
    }
    return [];
  });
  const [botProfiles, setBotProfiles] = useState<Record<string, UserProfile>>(() => {
    if (testBotState) return testBotState.profiles;
    if (isTestRoom) {
      return createBotPresetRoster('3x3', room.minBirthYear, room.maxBirthYear).profiles;
    }
    return {};
  });
  const [myTestRole, setMyTestRole] = useState<'observer' | 'male' | 'female'>(() =>
    isTestRoom && isLocalAdminPreview ? 'observer' : isTestRoom ? user.gender : 'observer'
  );
  const [testTimeOffsetMs, setTestTimeOffsetMs] = useState<number>(0);
  const [simMessages, setSimMessages] = useState<Record<string, SimulatedMessage[]>>({});
  const [simPairReady, setSimPairReady] = useState(true);

  // Real Firestore Chat state
  const [pairReady, setPairReady] = useState(false);
  const [messages, setMessages] = useState<PairMessage[]>([]);
  const [messageInput, setMessageInput] = useState('');
  const [sending, setSending] = useState(false);

  // Crush & Match state
  const [selectedCrushes, setSelectedCrushes] = useState<string[]>([]);
  const [savedCrushes, setSavedCrushes] = useState<string[]>([]);
  const [admiredByUids, setAdmiredByUids] = useState<string[]>([]);
  const [savingCrush, setSavingCrush] = useState(false);

  const turnTrackerRef = useRef<{
    round: number;
    wasPaired: boolean;
    enteredAt: number;
    roundEndTime: number;
    messaged: boolean;
  } | null>(null);
  const penaltyTriggeredRef = useRef(false);
  const initializedPairKeyRef = useRef<string>('');
  const roundMarkedMessagedRef = useRef<string>('');
  const processedMatchesRef = useRef<Set<string>>(new Set());
  const chatScrollRef = useRef<HTMLDivElement>(null);
  const replyTimersRef = useRef<number[]>([]);

  useEffect(() => {
    setLiveRoom(room);
    setConfirmDelete(false);
  }, [room]);

  useEffect(() => {
    if (!isTestRoom) return;
    if (testBotState) {
      setBotParticipants(testBotState.participants);
      setBotProfiles(testBotState.profiles);
    }
  }, [isTestRoom, testBotState]);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    return () => {
      replyTimersRef.current.forEach((t) => window.clearTimeout(t));
      replyTimersRef.current = [];
    };
  }, []);

  // Live room document listener
  useEffect(() => {
    if (isLocalAdminPreview) return;
    const path = `rooms/${room.id}`;
    const unsub = onSnapshot(
      doc(db, 'rooms', room.id),
      (snap) => {
        if (snap.exists()) {
          setLiveRoom(snap.data() as Room);
        }
      },
      (err) => handleFirestoreError(err, OperationType.GET, path)
    );
    return unsub;
  }, [room.id, isLocalAdminPreview]);

  // Live participants listener for real rooms
  useEffect(() => {
    if (useLocalSimulation) return;
    const path = `rooms/${room.id}/participants`;
    const q = query(collection(db, 'rooms', room.id, 'participants'), limit(100));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => d.data() as RoomParticipant);
        setFirestoreParticipants(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, path)
    );
    return unsub;
  }, [room.id, useLocalSimulation]);

  // Effective participant list
  const participants = useMemo<RoomParticipant[]>(() => {
    if (!useLocalSimulation) return firestoreParticipants;
    if (!isTestRoom) {
      return [
        {
          uid: user.uid,
          nickname: user.nickname,
          birthYear: user.birthYear,
          gender: user.gender,
          avatarIndex: user.avatarIndex,
          photoUrl: user.photoUrl,
          joinedAt: Date.now(),
        },
      ];
    }
    if (myTestRole === 'observer') {
      return botParticipants;
    }
    const humanParticipant: RoomParticipant = {
      uid: user.uid,
      nickname: `${user.nickname}(나)`,
      birthYear: user.birthYear,
      gender: myTestRole,
      avatarIndex: user.avatarIndex,
      photoUrl: user.photoUrl,
      joinedAt: liveRoom.createdBy ? liveRoom.startTime - 1000 : Date.now() - 1000,
    };
    return [...botParticipants, humanParticipant];
  }, [
    useLocalSimulation,
    firestoreParticipants,
    isTestRoom,
    myTestRole,
    botParticipants,
    user,
    liveRoom.createdBy,
    liveRoom.startTime,
  ]);

  const maleParticipants = useMemo(
    () => participants.filter((p) => p.gender === 'male'),
    [participants]
  );
  const femaleParticipants = useMemo(
    () => participants.filter((p) => p.gender === 'female'),
    [participants]
  );

  const countOverride = useMemo(() => {
    if (useLocalSimulation) {
      return {
        maleCount: maleParticipants.length,
        femaleCount: femaleParticipants.length,
      };
    }
    return {
      maleCount: Math.max(liveRoom.maleCount, maleParticipants.length),
      femaleCount: Math.max(liveRoom.femaleCount, femaleParticipants.length),
    };
  }, [
    useLocalSimulation,
    maleParticipants.length,
    femaleParticipants.length,
    liveRoom.maleCount,
    liveRoom.femaleCount,
  ]);

  const effectiveNowMs = isTestRoom ? nowMs + testTimeOffsetMs : nowMs;
  const actualRoomEndTime = getRoomRotationEndTime(liveRoom, countOverride);
  const effectiveStatus = getEffectiveRoomStatus(liveRoom, effectiveNowMs, countOverride);

  // Round timing calculation (bounded by zero-repeat total rounds)
  const roundMs = liveRoom.roundMinutes * 60 * 1000;
  const elapsedMs = Math.max(0, effectiveNowMs - liveRoom.startTime);
  const maxRotationRounds = getMaxRotationRounds(
    countOverride.maleCount,
    countOverride.femaleCount
  );
  const scheduleRounds = Math.max(
    1,
    Math.ceil(Math.max(0, liveRoom.endTime - liveRoom.startTime) / roundMs)
  );
  const totalRoundsInSession =
    maxRotationRounds > 0 ? Math.min(maxRotationRounds, scheduleRounds) : scheduleRounds;

  const currentRound =
    effectiveStatus === 'live'
      ? Math.min(totalRoundsInSession, Math.floor(elapsedMs / roundMs) + 1)
      : 0;

  const currentRoundEndTime =
    effectiveStatus === 'live'
      ? Math.min(actualRoomEndTime, liveRoom.startTime + currentRound * roundMs)
      : actualRoomEndTime;

  const roundSecondsLeft =
    effectiveStatus === 'live'
      ? Math.max(0, Math.ceil((currentRoundEndTime - effectiveNowMs) / 1000))
      : 0;
  const roomSecondsLeft =
    effectiveStatus === 'wait'
      ? Math.max(0, Math.ceil((liveRoom.startTime - effectiveNowMs) / 1000))
      : effectiveStatus === 'live'
      ? Math.max(0, Math.ceil((actualRoomEndTime - effectiveNowMs) / 1000))
      : 0;

  const showThirtySecWarning = effectiveStatus === 'live' && roundSecondsLeft <= 30;
  const showTenSecWarning = effectiveStatus === 'live' && roundSecondsLeft <= 10;
  const hasNextRound =
    effectiveStatus === 'live' && currentRound >= 1 && currentRound < totalRoundsInSession;

  const roundSchedule = useMemo(() => {
    if (effectiveStatus !== 'live' || currentRound < 1) {
      return { pairs: [], resting: [] as RoomParticipant[] };
    }
    return computeAllPairsForRound(participants, currentRound);
  }, [effectiveStatus, currentRound, participants]);

  const currentPairing = useMemo(() => {
    if (effectiveStatus !== 'live' || currentRound < 1) {
      return { partner: null, pairId: null, maleId: null, femaleId: null, isResting: true };
    }
    if (isTestRoom && myTestRole === 'observer') {
      return { partner: null, pairId: null, maleId: null, femaleId: null, isResting: true };
    }
    return computeRoundPairing(participants, currentRound, user.uid);
  }, [effectiveStatus, currentRound, participants, user.uid, isTestRoom, myTestRole]);

  const nextRoundPairing = useMemo(() => {
    if (!hasNextRound) return null;
    if (isTestRoom && myTestRole === 'observer') return null;
    return computeRoundPairing(participants, currentRound + 1, user.uid);
  }, [hasNextRound, participants, currentRound, user.uid, isTestRoom, myTestRole]);

  // Check inactivity penalty when round advances or room ends (REAL rooms only)
  useEffect(() => {
    if (useLocalSimulation) return;

    const prev = turnTrackerRef.current;
    if (
      prev &&
      !penaltyTriggeredRef.current &&
      prev.wasPaired &&
      !prev.messaged &&
      (currentRound !== prev.round || effectiveStatus === 'end')
    ) {
      const activeDuration = Math.min(Date.now(), prev.roundEndTime) - prev.enteredAt;
      if (activeDuration >= 15000) {
        penaltyTriggeredRef.current = true;
        onPenalizeInactivity(
          `Round ${prev.round}에서 자신의 차례에 채팅을 입력하지 않아 1일간 이용이 제한되었습니다.`
        );
        return;
      }
    }

    if (effectiveStatus === 'live' && currentRound >= 1) {
      const isSameRound = prev && prev.round === currentRound;
      if (!isSameRound) {
        turnTrackerRef.current = {
          round: currentRound,
          wasPaired: !currentPairing.isResting && !!currentPairing.partner,
          enteredAt: Date.now(),
          roundEndTime: currentRoundEndTime,
          messaged: false,
        };
      } else if (prev) {
        if (!prev.wasPaired && !currentPairing.isResting && currentPairing.partner) {
          prev.wasPaired = true;
          prev.enteredAt = Date.now();
        }
      }
    } else if (effectiveStatus === 'end') {
      turnTrackerRef.current = null;
      if (user.pendingRoundRoomId === room.id && user.pendingRoundMessaged) {
        updateDoc(doc(db, 'users', user.uid), {
          pendingRoundRoomId: '',
          pendingRoundNumber: 0,
          pendingRoundEndTime: 0,
          pendingRoundMessaged: true,
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }
    }
  }, [
    useLocalSimulation,
    effectiveStatus,
    currentRound,
    currentPairing.isResting,
    currentPairing.partner,
    currentRoundEndTime,
    onPenalizeInactivity,
    room.id,
    user.pendingRoundMessaged,
    user.pendingRoundRoomId,
    user.uid,
  ]);

  // Ensure Pair doc exists (REAL rooms only)
  useEffect(() => {
    if (useLocalSimulation) {
      setPairReady(true);
      return;
    }

    setPairReady(false);
    setMessages([]);

    if (
      effectiveStatus !== 'live' ||
      currentRound < 1 ||
      currentPairing.isResting ||
      !currentPairing.pairId ||
      !currentPairing.maleId ||
      !currentPairing.femaleId
    ) {
      return;
    }

    const pairId = currentPairing.pairId;
    const maleId = currentPairing.maleId;
    const femaleId = currentPairing.femaleId;
    const pairRef = doc(db, 'rooms', room.id, 'rounds', String(currentRound), 'pairs', pairId);
    const pairPath = `rooms/${room.id}/rounds/${currentRound}/pairs/${pairId}`;

    const pairKey = `${room.id}_${currentRound}_${pairId}`;
    if (initializedPairKeyRef.current === pairKey) {
      setPairReady(true);
      return;
    }

    let cancelled = false;

    const initPair = async () => {
      try {
        await runTransaction(db, async (tx) => {
          const snap = await tx.get(pairRef);
          if (!snap.exists()) {
            tx.set(pairRef, {
              pairId,
              roomId: room.id,
              roundNumber: currentRound,
              maleId,
              femaleId,
              maleMessaged: false,
              femaleMessaged: false,
              createdAt: serverTimestamp(),
            });
          }
        });

        if (currentRoundEndTime - Date.now() >= 20000) {
          await updateDoc(doc(db, 'users', user.uid), {
            pendingRoundRoomId: room.id,
            pendingRoundNumber: currentRound,
            pendingRoundEndTime: currentRoundEndTime,
            pendingRoundMessaged: false,
            updatedAt: serverTimestamp(),
          });
        }

        initializedPairKeyRef.current = pairKey;
        if (!cancelled) {
          setPairReady(true);
        }
      } catch (err) {
        if (!cancelled) {
          handleFirestoreError(err, OperationType.WRITE, pairPath);
        }
      }
    };

    initPair();
    return () => {
      cancelled = true;
    };
  }, [
    useLocalSimulation,
    effectiveStatus,
    currentRound,
    currentPairing.isResting,
    currentPairing.pairId,
    currentPairing.maleId,
    currentPairing.femaleId,
    room.id,
    user.uid,
  ]);

  // Subscribe to real-time 1:1 messages (REAL rooms only)
  useEffect(() => {
    if (useLocalSimulation || !pairReady || !currentPairing.pairId || currentRound < 1) return;

    const pairId = currentPairing.pairId;
    const messagesPath = `rooms/${room.id}/rounds/${currentRound}/pairs/${pairId}/messages`;
    const q = query(
      collection(db, 'rooms', room.id, 'rounds', String(currentRound), 'pairs', pairId, 'messages'),
      orderBy('createdAt', 'asc'),
      limit(100)
    );

    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<PairMessage, 'id'>),
        }));
        setMessages(list);
        if (list.some((m) => m.senderId === user.uid) && turnTrackerRef.current) {
          turnTrackerRef.current.messaged = true;
        }
      },
      (err) => handleFirestoreError(err, OperationType.LIST, messagesPath)
    );

    return unsub;
  }, [useLocalSimulation, pairReady, currentPairing.pairId, currentRound, room.id, user.uid]);

  // Test Room Bot Auto-Chat Engine
  useEffect(() => {
    if (!isTestRoom || effectiveStatus !== 'live' || currentRound < 1) return;
    setSimPairReady(true);

    const tick = () => {
      setSimMessages((prev) => {
        let changed = false;
        const next = { ...prev };

        roundSchedule.pairs.forEach((pair) => {
          const key = `${currentRound}:${pair.pairId}`;
          const existing = next[key] || [];
          const bothBots = isBotUid(pair.male.uid) && isBotUid(pair.female.uid);

          if (bothBots) {
            if (existing.length < 5) {
              const turn = getDialogueTurn(currentRound, existing.length, pair.pairId);
              if (turn) {
                const sender = turn.speaker === 'male' ? pair.male : pair.female;
                next[key] = [
                  ...existing,
                  {
                    id: `sim_${currentRound}_${pair.pairId}_${existing.length}_${Date.now()}`,
                    senderId: sender.uid,
                    senderName: sender.nickname,
                    text: turn.text,
                    createdAtMs: Date.now(),
                  },
                ];
                changed = true;
              }
            }
          } else {
            if (existing.length === 0) {
              const botSide = isBotUid(pair.male.uid) ? pair.male : pair.female;
              next[key] = [
                {
                  id: `sim_greet_${currentRound}_${pair.pairId}_${Date.now()}`,
                  senderId: botSide.uid,
                  senderName: botSide.nickname,
                  text: `안녕하세요! Round ${currentRound}에서 만나 뵙게 되어 반가워요 😊`,
                  createdAtMs: Date.now(),
                },
              ];
              changed = true;
            }
          }
        });

        return changed ? next : prev;
      });
    };

    const initTimer = window.setTimeout(tick, 600);
    const intervalId = window.setInterval(tick, 2200);
    return () => {
      window.clearTimeout(initTimer);
      window.clearInterval(intervalId);
    };
  }, [isTestRoom, effectiveStatus, currentRound, roundSchedule.pairs]);

  const activeSimMessages = useMemo(() => {
    if (!isTestRoom || !currentPairing.pairId || currentRound < 1) return [];
    return simMessages[`${currentRound}:${currentPairing.pairId}`] || [];
  }, [isTestRoom, currentPairing.pairId, currentRound, simMessages]);

  useEffect(() => {
    if (chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
    }
  }, [messages.length, activeSimMessages.length, showThirtySecWarning, showTenSecWarning]);

  // Bot simulation controls
  const updateTestBots = (
    nextParticipants: RoomParticipant[],
    nextProfiles: Record<string, UserProfile>
  ) => {
    setBotParticipants(nextParticipants);
    setBotProfiles(nextProfiles);
    onSyncTestRoomBots?.(room.id, nextParticipants, nextProfiles);
  };

  const handleAddBot = (gender: Gender) => {
    const mCount = maleParticipants.length;
    const fCount = femaleParticipants.length;
    const quota = computeGenderQuota(gender, mCount, fCount);
    if (!quota.canJoin) {
      onNotify(
        `성비 균형 제한(+1명)으로 현재 ${gender === 'male' ? '남성' : '여성'} 봇을 더 추가할 수 없습니다. 상대 성별 봇을 먼저 입장시켜 주세요.`
      );
      return;
    }
    const existingUids = new Set(botParticipants.map((p) => p.uid));
    const created = createNextSingleBot(
      gender,
      liveRoom.minBirthYear,
      liveRoom.maxBirthYear,
      existingUids,
      Date.now()
    );
    if (!created) {
      onNotify(`${gender === 'male' ? '남성' : '여성'} 테스트 봇은 최대 6명까지 입장할 수 있습니다.`);
      return;
    }
    const nextParts = [...botParticipants, created.participant];
    const nextProfs = { ...botProfiles, [created.profile.uid]: created.profile };
    updateTestBots(nextParts, nextProfs);
    onNotify(`${created.participant.nickname}이(가) 방에 입장했습니다.`);
  };

  const handleResetBots = (preset: '3x3' | 'none') => {
    const roster = createBotPresetRoster(preset, liveRoom.minBirthYear, liveRoom.maxBirthYear);
    setSimMessages({});
    updateTestBots(roster.participants, roster.profiles);
    onNotify(
      preset === '3x3'
        ? '남 3명 · 여 3명 테스트 봇이 재입장했습니다.'
        : '모든 테스트 봇을 퇴장시켰습니다.'
    );
  };

  // Time fast-forward controls in Test Room
  const handleJumpToStart = () => {
    setTestTimeOffsetMs(liveRoom.startTime - nowMs + 500);
    onNotify('대기 시간을 건너뛰고 로테이션을 즉시 시작했습니다.');
  };

  const handleJumpToLastThirtySec = () => {
    if (effectiveStatus !== 'live' || currentRound < 1) return;
    const targetTime = Math.max(
      liveRoom.startTime + (currentRound - 1) * roundMs + 1000,
      currentRoundEndTime - 29 * 1000
    );
    setTestTimeOffsetMs(targetTime - nowMs);
    onNotify('현재 라운드 종료 30초 전 안내 시점으로 이동했습니다.');
  };

  const handleJumpToLastTenSec = () => {
    if (effectiveStatus !== 'live' || currentRound < 1) return;
    const targetTime = Math.max(
      liveRoom.startTime + (currentRound - 1) * roundMs + 1000,
      currentRoundEndTime - 10 * 1000
    );
    setTestTimeOffsetMs(targetTime - nowMs);
    onNotify('라운드 종료 10초 전 다음 매칭 안내 시점으로 이동했습니다.');
  };

  const handleConfirmReportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reportingTarget || !onReportUser || submittingReport) return;
    setSubmittingReport(true);
    try {
      await onReportUser({
        uid: reportingTarget.uid,
        nickname: reportingTarget.nickname,
        roomId: room.id,
        reason: reportReason.trim() || '불량이용자 신고',
      });
      setReportingTarget(null);
      setReportReason('비매너 언행 / 불쾌한 대화');
    } finally {
      setSubmittingReport(false);
    }
  };

  const handleJumpNextRound = () => {
    const targetRound = Math.max(1, currentRound) + 1;
    const nextRoundStart = liveRoom.startTime + (targetRound - 1) * roundMs;
    if (
      (maxRotationRounds > 0 && targetRound > maxRotationRounds) ||
      nextRoundStart >= actualRoomEndTime
    ) {
      setTestTimeOffsetMs(actualRoomEndTime - nowMs + 500);
      onNotify('모든 인원 로테이션이 완료되어 추가 라운드 없이 방이 종료되었습니다.');
      return;
    }
    setTestTimeOffsetMs(nextRoundStart - nowMs + 500);
    onNotify(`Round ${targetRound}(으)로 전환하여 새로운 상대와 매칭되었습니다.`);
  };

  const handleJumpToEnd = () => {
    setTestTimeOffsetMs(actualRoomEndTime - nowMs + 500);
    onNotify('로테이션을 종료하고 호감 매칭 결과 화면으로 이동했습니다.');
  };

  // Send message (Real Firestore OR Test Room Bot Reply)
  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = messageInput.trim();
    if (!text || !currentPairing.pairId || currentRound < 1 || roundSecondsLeft === 0 || sending) {
      return;
    }

    if (isTestRoom) {
      const pairId = currentPairing.pairId;
      const roundAtSend = currentRound;
      const partner = currentPairing.partner;
      const key = `${roundAtSend}:${pairId}`;
      const userMsg: SimulatedMessage = {
        id: `sim_user_${Date.now()}`,
        senderId: user.uid,
        senderName: `${user.nickname}(나)`,
        text: text.slice(0, 500),
        createdAtMs: Date.now(),
      };
      setMessageInput('');
      setSimMessages((prev) => ({
        ...prev,
        [key]: [...(prev[key] || []), userMsg],
      }));

      if (partner && isBotUid(partner.uid)) {
        const timerId = window.setTimeout(() => {
          const replyText = getBotReplyToHuman(text, botProfiles[partner.uid], roundAtSend);
          const botMsg: SimulatedMessage = {
            id: `sim_bot_reply_${Date.now()}`,
            senderId: partner.uid,
            senderName: partner.nickname,
            text: replyText,
            createdAtMs: Date.now(),
          };
          setSimMessages((prev) => ({
            ...prev,
            [key]: [...(prev[key] || []), botMsg],
          }));
        }, 900);
        replyTimersRef.current.push(timerId);
      }
      return;
    }

    if (isLocalAdminPreview) return;

    const pairId = currentPairing.pairId;
    const msgId = `msg_${user.uid}_${Date.now()}`;
    const msgPath = `rooms/${room.id}/rounds/${currentRound}/pairs/${pairId}/messages/${msgId}`;
    const pairRef = doc(db, 'rooms', room.id, 'rounds', String(currentRound), 'pairs', pairId);

    setSending(true);
    setMessageInput('');
    try {
      await setDoc(
        doc(
          db,
          'rooms',
          room.id,
          'rounds',
          String(currentRound),
          'pairs',
          pairId,
          'messages',
          msgId
        ),
        {
          senderId: user.uid,
          senderName: user.nickname,
          text: text.slice(0, 500),
          createdAt: serverTimestamp(),
        }
      );

      const roundMsgKey = `${room.id}_${currentRound}_${pairId}`;
      const alreadyMarkedThisRound =
        roundMarkedMessagedRef.current === roundMsgKey ||
        (turnTrackerRef.current?.round === currentRound &&
          turnTrackerRef.current.messaged &&
          user.pendingRoundRoomId === room.id &&
          user.pendingRoundNumber === currentRound &&
          user.pendingRoundMessaged === true);

      if (!alreadyMarkedThisRound) {
        const pairField = user.gender === 'male' ? { maleMessaged: true } : { femaleMessaged: true };
        await updateDoc(pairRef, pairField);
        await updateDoc(doc(db, 'users', user.uid), {
          pendingRoundRoomId: room.id,
          pendingRoundNumber: currentRound,
          pendingRoundEndTime: currentRoundEndTime,
          pendingRoundMessaged: true,
          updatedAt: serverTimestamp(),
        });
        roundMarkedMessagedRef.current = roundMsgKey;
      }

      if (turnTrackerRef.current && turnTrackerRef.current.round === currentRound) {
        turnTrackerRef.current.messaged = true;
      }
    } catch (err) {
      setMessageInput(text);
      handleFirestoreError(err, OperationType.WRITE, msgPath);
    } finally {
      setSending(false);
    }
  };

  const sessionPartners = useMemo(() => {
    if (effectiveStatus !== 'end') return [];
    const maxR = Math.max(1, totalRoundsInSession);
    if (isTestRoom && myTestRole === 'observer') return [];
    return computeAllSessionPartners(participants, maxR, user.uid);
  }, [effectiveStatus, participants, totalRoundsInSession, user.uid, isTestRoom, myTestRole]);

  // Simulate bots admiring back in test room
  useEffect(() => {
    if (!isTestRoom || effectiveStatus !== 'end') return;
    if (sessionPartners.length === 0) {
      setAdmiredByUids([]);
      return;
    }
    setAdmiredByUids(sessionPartners.slice(0, 2).map((p) => p.uid));
  }, [isTestRoom, effectiveStatus, sessionPartners]);

  useEffect(() => {
    if (useLocalSimulation || effectiveStatus !== 'end') return;

    const myCrushPath = `rooms/${room.id}/crushes/${user.uid}`;
    const unsubMine = onSnapshot(
      doc(db, 'rooms', room.id, 'crushes', user.uid),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as { targetIds?: string[] };
          const targets = data.targetIds || [];
          setSavedCrushes(targets);
          setSelectedCrushes(targets);
        }
      },
      (err) => handleFirestoreError(err, OperationType.GET, myCrushPath)
    );

    const crushesListPath = `rooms/${room.id}/crushes`;
    const qAdmirers = query(
      collection(db, 'rooms', room.id, 'crushes'),
      where('targetIds', 'array-contains', user.uid),
      limit(50)
    );
    const unsubAdmirers = onSnapshot(
      qAdmirers,
      (snap) => {
        setAdmiredByUids(snap.docs.map((d) => d.id));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, crushesListPath)
    );

    return () => {
      unsubMine();
      unsubAdmirers();
    };
  }, [useLocalSimulation, effectiveStatus, room.id, user.uid]);

  const mutualMatchUids = useMemo(() => {
    return savedCrushes.filter((uid) => admiredByUids.includes(uid));
  }, [savedCrushes, admiredByUids]);

  useEffect(() => {
    if (useLocalSimulation || effectiveStatus !== 'end' || mutualMatchUids.length === 0) return;

    mutualMatchUids.forEach(async (partnerId) => {
      const recordId = `${room.id}_${partnerId}`;
      if (processedMatchesRef.current.has(recordId)) return;
      processedMatchesRef.current.add(recordId);

      const recordRef = doc(db, 'users', user.uid, 'matched_records', recordId);
      const userRef = doc(db, 'users', user.uid);
      try {
        const existingSnap = await getDoc(recordRef);
        if (!existingSnap.exists()) {
          await runTransaction(db, async (tx) => {
            const txSnap = await tx.get(recordRef);
            if (!txSnap.exists()) {
              tx.set(recordRef, {
                userId: user.uid,
                partnerId,
                roomId: room.id,
                createdAt: serverTimestamp(),
              });
              tx.update(userRef, {
                matchedCount: increment(1),
                updatedAt: serverTimestamp(),
              });
            }
          });
        }
      } catch (err) {
        processedMatchesRef.current.delete(recordId);
        handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}/matched_records/${recordId}`);
      }
    });
  }, [useLocalSimulation, effectiveStatus, mutualMatchUids, room.id, user.uid]);

  const handleToggleCrush = (targetUid: string) => {
    if (selectedCrushes.includes(targetUid)) {
      setSelectedCrushes(selectedCrushes.filter((id) => id !== targetUid));
    } else {
      if (selectedCrushes.length >= 2) {
        onNotify('호감 표시는 최대 2명까지만 선택할 수 있습니다.');
        return;
      }
      setSelectedCrushes([...selectedCrushes, targetUid]);
    }
  };

  const handleSaveCrushes = async () => {
    if (isTestRoom) {
      setSavedCrushes(selectedCrushes);
      onNotify('테스트 호감 선택이 반영되었습니다! 상호 매칭 결과를 확인해 보세요.');
      return;
    }
    if (isLocalAdminPreview) return;
    setSavingCrush(true);
    const path = `rooms/${room.id}/crushes/${user.uid}`;
    try {
      await setDoc(doc(db, 'rooms', room.id, 'crushes', user.uid), {
        userId: user.uid,
        roomId: room.id,
        targetIds: selectedCrushes,
        updatedAt: serverTimestamp(),
      });
      onNotify('호감 선택이 저장되었습니다!');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    } finally {
      setSavingCrush(false);
    }
  };

  const crushDeadlineMs = actualRoomEndTime + 3 * 60 * 1000;
  const crushSecondsLeft = Math.max(0, Math.ceil((crushDeadlineMs - effectiveNowMs) / 1000));

  const displayedMessages = isTestRoom
    ? activeSimMessages.map((m) => ({
        id: m.id,
        senderId: m.senderId,
        senderName: m.senderName,
        text: m.text,
        timeStr: new Date(m.createdAtMs).toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
        }),
      }))
    : messages.map((m) => ({
        id: m.id,
        senderId: m.senderId,
        senderName: m.senderName,
        text: m.text,
        timeStr: m.createdAt
          ? m.createdAt.toDate().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
          : '',
      }));

  const botOnlyPairs = isTestRoom
    ? roundSchedule.pairs.filter((p) => isBotUid(p.male.uid) && isBotUid(p.female.uid))
    : [];

  const maleCount = countOverride.maleCount;
  const femaleCount = countOverride.femaleCount;
  const maleMaxAllowed = Math.max(2, femaleCount + 1);
  const femaleMaxAllowed = Math.max(2, maleCount + 1);
  const maleProgressPct =
    maleCount === 0 ? 0 : Math.min(100, Math.round((maleCount / maleMaxAllowed) * 100));
  const femaleProgressPct =
    femaleCount === 0 ? 0 : Math.min(100, Math.round((femaleCount / femaleMaxAllowed) * 100));

  return (
    <div className="bg-white border border-[#e6e0d6] rounded-2xl p-3.5 sm:p-6 space-y-4 sm:space-y-6">
      {/* Room Top Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3.5 sm:pb-4 border-b border-[#e6e0d6]">
        <div className="min-w-0">
          <div className="text-xs font-semibold text-[#e14b64] mb-0.5 flex flex-wrap items-center gap-x-1.5">
            {isTestRoom && <span>[테스트 시뮬레이션]</span>}
            <span>
              {effectiveStatus === 'live'
                ? '진행 중인 로테이션'
                : effectiveStatus === 'wait'
                ? '시작 대기 중'
                : '세션 종료'}
            </span>
            <span aria-hidden="true">·</span>
            <span className="text-[#6b665f] tabular-nums">
              {liveRoom.minBirthYear}~{liveRoom.maxBirthYear}년생
            </span>
          </div>
          <h2 className="text-lg sm:text-xl font-bold text-[#1f1d1b] leading-snug break-words">
            {liveRoom.title}
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {isAdmin && onDeleteRoom && (
            confirmDelete ? (
              <div className="flex items-center gap-1.5 bg-red-50 border border-red-200 px-2.5 py-1 rounded-xl min-h-[44px]">
                <button
                  type="button"
                  onClick={() => onDeleteRoom(room.id)}
                  className="bg-red-600 text-white px-3 py-1.5 rounded-lg text-xs font-bold min-h-[36px]"
                >
                  삭제 확인
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="text-xs font-semibold text-[#6b665f] px-2 py-1.5 min-h-[36px]"
                >
                  취소
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="bg-red-50 hover:bg-red-100 text-red-600 px-3.5 py-2.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 min-h-[44px]"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>방 삭제</span>
              </button>
            )
          )}

          <button
            type="button"
            onClick={onExit}
            className="flex-1 sm:flex-initial justify-center bg-[#f4f2ee] hover:bg-[#e6e0d6] text-[#1f1d1b] px-4 py-2.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 min-h-[44px]"
          >
            <X className="w-4 h-4" />
            <span>로비로 나가기</span>
          </button>
        </div>
      </div>

      {/* Live Gender Balance Bar */}
      <div className="relative overflow-hidden bg-[#f4f2ee] rounded-xl px-3.5 py-2.5 text-xs flex items-center justify-between tabular-nums border border-[#e6e0d6]/70">
        <div
          aria-hidden="true"
          className="absolute inset-y-0 right-1/2 bg-blue-500/20 transition-all duration-300"
          style={{ width: `${maleProgressPct / 2}%` }}
        />
        <div
          aria-hidden="true"
          className="absolute inset-y-0 left-1/2 bg-[#e14b64]/20 transition-all duration-300"
          style={{ width: `${femaleProgressPct / 2}%` }}
        />
        <span className="relative z-10 flex-1 text-left font-medium text-[#1f1d1b]">
          남 <strong className="text-blue-700">{maleCount}</strong>/{maleMaxAllowed}명
        </span>
        <span className="relative z-10 text-[#c9c1b4] px-2">|</span>
        <span className="relative z-10 flex-1 text-right font-medium text-[#1f1d1b]">
          여 <strong className="text-[#c93b53]">{femaleCount}</strong>/{femaleMaxAllowed}명
        </span>
      </div>

      {/* Test Room Bot & Rotation Control Panel */}
      {isTestRoom && (
        <div className="bg-[#f8f6f3] border border-[#e6e0d6] rounded-2xl p-3.5 sm:p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <FlaskConical className="w-4 h-4 text-[#e14b64]" />
              <h3 className="text-xs font-bold text-[#1f1d1b]">
                테스트 봇 & 로테이션 제어
              </h3>
            </div>
            <span className="text-[11px] font-semibold text-[#6b665f] tabular-nums">
              {maxRotationRounds > 0
                ? `총 ${maxRotationRounds}라운드 1회 순환 후 자동 종료`
                : '남·여 1명 이상 입장 시 매칭 시작'}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 text-xs">
            <button
              type="button"
              onClick={() => handleAddBot('male')}
              className="bg-white border border-[#d5cfc4] hover:border-[#1f1d1b] px-3 py-2 rounded-xl font-semibold flex items-center justify-center gap-1.5 min-h-[44px]"
            >
              <UserPlus className="w-3.5 h-3.5 text-blue-600 shrink-0" />
              <span>+ 남성 봇</span>
            </button>
            <button
              type="button"
              onClick={() => handleAddBot('female')}
              className="bg-white border border-[#d5cfc4] hover:border-[#1f1d1b] px-3 py-2 rounded-xl font-semibold flex items-center justify-center gap-1.5 min-h-[44px]"
            >
              <UserPlus className="w-3.5 h-3.5 text-[#e14b64] shrink-0" />
              <span>+ 여성 봇</span>
            </button>
            <button
              type="button"
              onClick={() => handleResetBots('3x3')}
              className="bg-white border border-[#d5cfc4] hover:bg-[#faf9f7] px-3 py-2 rounded-xl font-semibold min-h-[44px]"
            >
              남3·여3 세팅
            </button>
            <button
              type="button"
              onClick={() => handleResetBots('none')}
              className="bg-white border border-[#d5cfc4] hover:bg-red-50 text-[#6b665f] hover:text-red-600 px-3 py-2 rounded-xl font-semibold min-h-[44px]"
            >
              봇 모두 퇴장
            </button>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2.5 border-t border-[#e6e0d6] text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-semibold text-[#6b665f] mr-1 w-full sm:w-auto">
                내 테스트 역할:
              </span>
              {(
                [
                  { key: 'observer', label: '전체 관전' },
                  { key: 'male', label: '남성 참여' },
                  { key: 'female', label: '여성 참여' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setMyTestRole(opt.key)}
                  className={`px-3 py-2 rounded-lg text-[11px] font-semibold border transition min-h-[40px] ${
                    myTestRole === opt.key
                      ? 'bg-[#1f1d1b] border-[#1f1d1b] text-white'
                      : 'bg-white border-[#d5cfc4] text-[#6b665f] hover:text-[#1f1d1b]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {effectiveStatus === 'wait' && (
                <button
                  type="button"
                  onClick={handleJumpToStart}
                  className="bg-[#e14b64] text-white px-3 py-2 rounded-lg text-[11px] font-bold flex items-center gap-1 min-h-[40px]"
                >
                  <FastForward className="w-3.5 h-3.5" />
                  <span>대기 생략 · 즉시 시작</span>
                </button>
              )}
              {effectiveStatus === 'live' && (
                <>
                  <button
                    type="button"
                    onClick={handleJumpToLastThirtySec}
                    className="bg-[#fff0f3] border border-[#f5b7c2] text-[#e14b64] px-3 py-2 rounded-lg text-[11px] font-bold flex items-center gap-1 min-h-[40px]"
                  >
                    <Timer className="w-3.5 h-3.5" />
                    <span>30초 남음</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleJumpToLastTenSec}
                    className="bg-[#fff8eb] border border-[#f3d9b1] text-[#8a5a00] px-3 py-2 rounded-lg text-[11px] font-bold flex items-center gap-1 min-h-[40px]"
                  >
                    <Timer className="w-3.5 h-3.5" />
                    <span>10초 남음</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleJumpNextRound}
                    className="bg-[#1f1d1b] hover:bg-[#e14b64] text-white px-3 py-2 rounded-lg text-[11px] font-bold flex items-center gap-1 transition min-h-[40px]"
                  >
                    <FastForward className="w-3.5 h-3.5" />
                    <span>다음 라운드 전환</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleJumpToEnd}
                    className="bg-[#fff8eb] border border-[#f3d9b1] text-[#8a5a00] px-3 py-2 rounded-lg text-[11px] font-bold min-h-[40px]"
                  >
                    세션 종료 이동
                  </button>
                </>
              )}
              {testTimeOffsetMs !== 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setTestTimeOffsetMs(0);
                    setSimMessages({});
                  }}
                  className="bg-white border border-[#d5cfc4] text-[#6b665f] px-3 py-2 rounded-lg text-[11px] font-semibold flex items-center gap-1 min-h-[40px]"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>시간 초기화</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {!isTestRoom && isLocalAdminPreview && (
        <div className="bg-[#fff8eb] border border-[#f3d9b1] rounded-xl p-3.5 text-xs text-[#8a5a00]">
          Google 로그인 없이 관리자 화면 미리보기 중입니다. 봇 입장 및 로테이션 채팅 테스트를 하려면 로비에서 <strong>테스트 로테이션 방 만들기</strong>를 이용해 주세요.
        </div>
      )}

      {/* 1. Waiting Lobby */}
      {effectiveStatus === 'wait' && (
        <div className="space-y-5">
          <div className="bg-[#fff8eb] border border-[#f3d9b1] rounded-2xl p-5 text-center space-y-2">
            <p className="text-xs font-semibold text-[#8a5a00]">시작까지 남은 시간</p>
            <p className="text-3xl font-extrabold text-[#1f1d1b] tabular-nums">
              {formatMMSS(roomSecondsLeft)}
            </p>
            <p className="text-xs text-[#6b665f] max-w-md mx-auto leading-relaxed">
              시작 시각이 되면 현재 입장한 참가자들이 중복 없이 1회씩만 1:1 로테이션 매칭됩니다.
            </p>
          </div>

          {!isTestRoom && (
            <div className="bg-[#fff0f3] border border-[#f9d0d8] rounded-xl p-4 flex items-start gap-3 text-xs text-[#8f2438]">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-[#e14b64]" />
              <p className="leading-relaxed">
                <strong>매너 안내:</strong> 자신의 1:1 대화 라운드가 시작되었는데도 채팅 메시지를 한 번도 입력하지 않으면 불량이용자로 처리되어 <strong>1일간 이용이 제한</strong>됩니다.
              </p>
            </div>
          )}

          <div className="space-y-3">
            <div className="flex items-center justify-between text-xs">
              <h3 className="font-bold text-sm text-[#1f1d1b] flex items-center gap-1.5">
                <Users className="w-4 h-4 text-[#6b665f]" />
                <span>현재 입장한 참가자</span>
              </h3>
              <span className="text-[#6b665f] tabular-nums">
                남 {maleParticipants.length}명 · 여 {femaleParticipants.length}명
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {participants.map((p) => {
                const isMe = p.uid === user.uid;
                return (
                  <button
                    key={p.uid}
                    type="button"
                    onClick={() => (!isLocalAdminPreview || isBotUid(p.uid)) && onSelectUser(p.uid)}
                    className="flex items-center gap-3 p-3 rounded-xl border border-[#e6e0d6] bg-[#faf9f7] hover:bg-white hover:border-[#c9c1b4] transition text-left min-h-[56px]"
                  >
                    <img
                      src={resolveUserPhotoUrl(p)}
                      alt={`${p.nickname} 프로필 사진`}
                      referrerPolicy="no-referrer"
                      onError={(e) => {
                        e.currentTarget.src = getUserAvatarUrl(p.gender, p.avatarIndex);
                      }}
                      className="w-10 h-10 rounded-full object-cover object-top border border-[#e6e0d6] bg-white shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold text-[#1f1d1b] truncate">
                        {p.nickname} {isMe && !p.nickname.includes('(나)') && '(나)'}
                      </p>
                      <p className="text-[11px] text-[#6b665f] tabular-nums">
                        {p.birthYear}년생 · {p.gender === 'male' ? '남성' : '여성'}{' '}
                        {(!isLocalAdminPreview || isBotUid(p.uid)) && '· 프로필 보기'}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* 2. Live 1:1 Rotation Chat */}
      {effectiveStatus === 'live' && (
        <div className="space-y-4 sm:space-y-5">
          <div className="bg-[#f8f6f3] p-3.5 sm:p-4 rounded-xl border border-[#e6e0d6] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
              <span className="font-extrabold text-sm text-[#e14b64] tabular-nums">
                Round {currentRound} / {totalRoundsInSession}
              </span>
              <span className="text-[#6b665f] inline-flex items-center gap-1 tabular-nums">
                <Clock className="w-3.5 h-3.5 text-[#e14b64]" />
                <span>
                  라운드 남은 시간{' '}
                  <strong className={showThirtySecWarning ? 'text-[#e14b64]' : 'text-[#1f1d1b]'}>
                    {formatMMSS(roundSecondsLeft)}
                  </strong>
                </span>
              </span>
              <span className="text-[#6b665f] tabular-nums">
                로테이션 종료까지 <strong className="text-[#1f1d1b]">{formatMMSS(roomSecondsLeft)}</strong>
              </span>
              <div className="text-[11px] text-[#6b665f] w-full">
                정각(시작 시각) 기준 <strong>{liveRoom.roundMinutes}분</strong> 고정 라운드 · 입장 시각과 무관하게 동시 진행 및 종료됩니다.
              </div>
            </div>

            {!currentPairing.isResting && currentPairing.partner && (
              <div className="flex items-center gap-2 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() => onSelectUser(currentPairing.partner!.uid)}
                  className="flex items-center gap-2.5 bg-white px-3.5 py-2 rounded-xl border border-[#e6e0d6] hover:border-[#e14b64] transition text-left min-h-[44px] flex-1 sm:flex-initial"
                >
                  <img
                    src={resolveUserPhotoUrl(currentPairing.partner)}
                    alt={`${currentPairing.partner.nickname} 프로필`}
                    referrerPolicy="no-referrer"
                    onError={(e) => {
                      if (currentPairing.partner) {
                        e.currentTarget.src = getUserAvatarUrl(
                          currentPairing.partner.gender,
                          currentPairing.partner.avatarIndex
                        );
                      }
                    }}
                    className="w-8 h-8 rounded-full object-cover object-top border border-[#e6e0d6] shrink-0"
                  />
                  <div className="min-w-0">
                    <p className="font-bold text-xs text-[#1f1d1b] truncate">
                      {currentPairing.partner.nickname} ({currentPairing.partner.birthYear}년생)
                    </p>
                    <p className="text-[11px] text-[#e14b64] font-semibold">프로필 상세 보기</p>
                  </div>
                </button>

                {onReportUser && (
                  <button
                    type="button"
                    disabled={reportedUids.includes(currentPairing.partner.uid)}
                    onClick={() =>
                      setReportingTarget({
                        uid: currentPairing.partner!.uid,
                        nickname: currentPairing.partner!.nickname,
                      })
                    }
                    className="bg-white border border-red-200 text-red-600 hover:bg-red-50 disabled:opacity-50 px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-1 min-h-[44px] shrink-0 transition"
                    title="불량이용자 신고 (12시간 매칭 제한)"
                  >
                    <Flag className="w-3.5 h-3.5" />
                    <span>{reportedUids.includes(currentPairing.partner.uid) ? '신고됨' : '신고'}</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Inline Bad-User Report Confirmation Box */}
          {reportingTarget && (
            <form
              onSubmit={handleConfirmReportSubmit}
              className="bg-red-50 border border-red-200 rounded-xl p-3.5 sm:p-4 space-y-2.5 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <p className="font-bold text-red-700">
                  {reportingTarget.nickname}님을 불량이용자로 신고합니다 (상대방 12시간 매칭제한 적용)
                </p>
                <button
                  type="button"
                  onClick={() => setReportingTarget(null)}
                  className="text-red-500 hover:text-red-700 p-1 min-h-[32px] min-w-[32px]"
                  aria-label="신고 닫기"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <select
                  value={reportReason}
                  onChange={(e) => setReportReason(e.target.value)}
                  className="flex-1 bg-white border border-red-200 rounded-xl px-3 py-2 text-base sm:text-xs text-[#1f1d1b]"
                >
                  <option value="비매너 언행 / 불쾌한 대화">비매너 언행 / 불쾌한 대화</option>
                  <option value="욕설 및 모욕적 발언">욕설 및 모욕적 발언</option>
                  <option value="부적절한 홍보 및 도배">부적절한 홍보 및 도배</option>
                  <option value="불건전한 만남 유도">불건전한 만남 유도</option>
                </select>
                <button
                  type="submit"
                  disabled={submittingReport}
                  className="bg-red-600 hover:bg-red-700 text-white px-4 py-2 rounded-xl font-bold min-h-[44px] disabled:opacity-50"
                >
                  {submittingReport ? '신고 처리 중...' : '신고 확정 (12시간 제한)'}
                </button>
              </div>
            </form>
          )}

          {/* User's own 1:1 chat box (hidden when pure observer in test room) */}
          {!(isTestRoom && myTestRole === 'observer') && (
            <>
              {currentPairing.isResting || !currentPairing.partner ? (
                <div className="bg-[#faf9f7] border border-[#e6e0d6] rounded-2xl p-6 sm:p-8 text-center space-y-3">
                  <div className="w-11 h-11 rounded-full bg-[#fff8eb] text-[#8a5a00] flex items-center justify-center mx-auto">
                    <Clock className="w-5 h-5" />
                  </div>
                  <h3 className="text-sm font-bold text-[#1f1d1b]">
                    이번 라운드는 휴식 대기 중입니다
                  </h3>
                  <p className="text-xs text-[#6b665f] max-w-sm mx-auto leading-relaxed">
                    현재 인원 성비로 인해 Round {currentRound}에서는 잠시 쉬어갑니다. 다음 라운드에 아직 만나지 않은 상대와 자동 연결됩니다.
                  </p>
                  <p className="text-sm font-bold text-[#1f1d1b] tabular-nums pt-1">
                    다음 라운드까지 {formatMMSS(roundSecondsLeft)}
                  </p>

                  {showTenSecWarning && (
                    <div className="bg-[#fff0f3] border border-[#f5b7c2] rounded-xl px-4 py-3 max-w-md mx-auto">
                      <p className="text-xs font-bold text-[#8f2438] leading-relaxed">
                        {hasNextRound && nextRoundPairing && !nextRoundPairing.isResting && nextRoundPairing.partner
                          ? `곧 매칭이 종료되고 10초 후 ${nextRoundPairing.partner.nickname}님과 매칭이 시작됩니다.`
                          : hasNextRound
                          ? `곧 라운드가 종료되고 다음 라운드도 인원 밸런스로 인해 ${liveRoom.roundMinutes}분간 휴식 라운드입니다.`
                          : '곧 모든 로테이션이 종료되어 호감 선택 화면으로 이동합니다.'}
                      </p>
                    </div>
                  )}
                </div>
              ) : (
                <div className="border border-[#e6e0d6] rounded-2xl overflow-hidden bg-[#faf9f7]">
                  {/* Match Announcement Banner pinned at the top of chat */}
                  <div className="bg-[#fff0f3] border-b border-[#f5b7c2] px-4 py-2.5 text-center">
                    <p className="text-xs font-bold text-[#8f2438] leading-snug">
                      {formatMatchBanner(
                        user.nickname,
                        user.birthYear,
                        currentPairing.partner.nickname,
                        currentPairing.partner.birthYear
                      )}
                    </p>
                  </div>

                  <div
                    ref={chatScrollRef}
                    className="p-3.5 sm:p-4 h-[46dvh] min-h-[250px] max-h-[420px] sm:h-[340px] overflow-y-auto flex flex-col gap-3"
                  >
                    {displayedMessages.length === 0 && (
                      <div className="text-center text-[#8c857b] my-auto text-xs space-y-1">
                        <p>아직 대화가 시작되지 않았습니다.</p>
                        <p>상대방 프로필을 확인하고 먼저 따뜻한 인사를 건네보세요.</p>
                      </div>
                    )}

                    {displayedMessages.map((msg) => {
                      const isMe = msg.senderId === user.uid;
                      return (
                        <div key={msg.id} className={`flex flex-col ${isMe ? 'items-end' : 'items-start'}`}>
                          <span className="text-[10px] text-[#6b665f] mb-1 px-1">
                            {msg.senderName} {msg.timeStr && `· ${msg.timeStr}`}
                          </span>
                          <div
                            className={`max-w-[82%] sm:max-w-[75%] px-3.5 py-2.5 rounded-2xl text-xs leading-relaxed ${
                              isMe
                                ? 'bg-[#e14b64] text-white rounded-br-none'
                                : 'bg-white text-[#1f1d1b] border border-[#e6e0d6] rounded-bl-none'
                            }`}
                          >
                            {msg.text}
                          </div>
                        </div>
                      );
                    })}

                    {/* 30-second remaining notice inside chat */}
                    {showThirtySecWarning && (
                      <div className="bg-[#fff8eb] border border-[#f3d9b1] rounded-xl px-3.5 py-2.5 text-center my-0.5">
                        <p className="text-xs font-bold text-[#8a5a00] leading-relaxed">
                          시간이 얼마 남지 않았습니다. 서로 마음에 들면 연락처를 교환하세요
                        </p>
                      </div>
                    )}

                    {/* 10-second remaining next-match / rest notice inside chat */}
                    {showTenSecWarning && (
                      <div className="bg-[#fff0f3] border border-[#f5b7c2] rounded-xl px-3.5 py-2.5 text-center my-0.5">
                        <p className="text-xs font-bold text-[#8f2438] leading-relaxed">
                          {hasNextRound && nextRoundPairing && !nextRoundPairing.isResting && nextRoundPairing.partner
                            ? `곧 매칭이 종료되고 10초 후 ${nextRoundPairing.partner.nickname}님과 매칭이 시작됩니다.`
                            : hasNextRound
                            ? `곧 매칭이 종료되고 다음 라운드는 인원 밸런스로 인해 ${liveRoom.roundMinutes}분간 휴식 라운드입니다.`
                            : '곧 마지막 매칭이 종료되어 로테이션이 마감됩니다.'}
                        </p>
                      </div>
                    )}
                  </div>

                  <form
                    onSubmit={handleSendMessage}
                    className="flex gap-2 p-2.5 sm:p-3 bg-white border-t border-[#e6e0d6]"
                  >
                    <input
                      type="text"
                      value={messageInput}
                      onChange={(e) => setMessageInput(e.target.value)}
                      disabled={
                        roundSecondsLeft === 0 ||
                        (!isTestRoom && !pairReady) ||
                        (isTestRoom && !simPairReady)
                      }
                      maxLength={500}
                      placeholder={
                        roundSecondsLeft === 0
                          ? '라운드가 종료되어 전환 중입니다...'
                          : '메시지를 입력하세요...'
                      }
                      className="flex-1 bg-[#faf9f7] border border-[#d5cfc4] rounded-xl px-3.5 py-2.5 text-base sm:text-xs focus:outline-none focus:border-[#e14b64] disabled:bg-[#f4f2ee] min-h-[44px]"
                    />
                    <button
                      type="submit"
                      disabled={
                        roundSecondsLeft === 0 ||
                        (!isTestRoom && !pairReady) ||
                        sending ||
                        !messageInput.trim()
                      }
                      className="bg-[#1f1d1b] hover:bg-[#e14b64] text-white px-4 sm:px-5 py-2.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition min-h-[44px] shrink-0 disabled:opacity-40"
                    >
                      {roundSecondsLeft === 0 ? (
                        <Lock className="w-3.5 h-3.5" />
                      ) : (
                        <Send className="w-3.5 h-3.5" />
                      )}
                      <span>전송</span>
                    </button>
                  </form>
                </div>
              )}
            </>
          )}

          {/* Test Room Live Multi-Pair Bot Monitor */}
          {isTestRoom && (
            <div className="space-y-3 pt-2 border-t border-[#e6e0d6]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-[#1f1d1b] flex items-center gap-1.5">
                  <Bot className="w-4 h-4 text-[#e14b64]" />
                  <span>
                    봇 페어 실시간 채팅 관전 · Round {currentRound}/{totalRoundsInSession} ({roundSchedule.pairs.length}쌍)
                  </span>
                </h3>
                {roundSchedule.resting.length > 0 && (
                  <span className="text-[11px] font-semibold text-[#8a5a00]">
                    이번 라운드 휴식: {roundSchedule.resting.map((r) => r.nickname).join(', ')}
                  </span>
                )}
              </div>

              {roundSchedule.pairs.length === 0 ? (
                <div className="bg-[#faf9f7] border border-[#e6e0d6] rounded-xl p-6 text-center text-xs text-[#6b665f]">
                  남녀 봇이 각 1명 이상 입장해야 1:1 매칭 및 상호 채팅이 시작됩니다.
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {(myTestRole === 'observer' ? roundSchedule.pairs : botOnlyPairs).map((pair, idx) => {
                    const pairMsgs = simMessages[`${currentRound}:${pair.pairId}`] || [];
                    return (
                      <div
                        key={pair.pairId}
                        className="border border-[#e6e0d6] rounded-xl bg-[#faf9f7] overflow-hidden flex flex-col"
                      >
                        <div className="bg-white px-3.5 py-2.5 border-b border-[#e6e0d6] flex items-center justify-between gap-2 text-xs">
                          <div className="flex items-center gap-1.5 min-w-0 font-bold text-[#1f1d1b]">
                            <MessageSquare className="w-3.5 h-3.5 text-[#e14b64] shrink-0" />
                            <button
                              type="button"
                              onClick={() => onSelectUser(pair.male.uid)}
                              className="hover:underline truncate min-h-[32px]"
                            >
                              {pair.male.nickname}
                            </button>
                            <span className="text-[#8c857b]">↔</span>
                            <button
                              type="button"
                              onClick={() => onSelectUser(pair.female.uid)}
                              className="hover:underline truncate min-h-[32px]"
                            >
                              {pair.female.nickname}
                            </button>
                          </div>
                          <span className="text-[10px] font-semibold text-[#6b665f] tabular-nums shrink-0">
                            페어 {idx + 1} · {pairMsgs.length}건
                          </span>
                        </div>

                        {/* Match announcement inside each bot pair chat */}
                        <div className="bg-[#fff0f3] border-b border-[#f5b7c2] px-3 py-1.5 text-center">
                          <p className="text-[11px] font-bold text-[#8f2438]">
                            {formatMatchBanner(
                              pair.male.nickname,
                              pair.male.birthYear,
                              pair.female.nickname,
                              pair.female.birthYear
                            )}
                          </p>
                        </div>

                        <div className="p-3 h-52 overflow-y-auto space-y-2">
                          {pairMsgs.length === 0 ? (
                            <p className="text-[11px] text-[#8c857b] text-center my-12">
                              대화 시작 대기 중...
                            </p>
                          ) : (
                            pairMsgs.map((m) => {
                              const isMaleSender = m.senderId === pair.male.uid;
                              return (
                                <div
                                  key={m.id}
                                  className={`flex flex-col ${isMaleSender ? 'items-start' : 'items-end'}`}
                                >
                                  <span className="text-[10px] text-[#6b665f] mb-0.5 px-1">
                                    {m.senderName}
                                  </span>
                                  <div
                                    className={`max-w-[85%] px-3 py-1.5 rounded-xl text-[11px] leading-relaxed ${
                                      isMaleSender
                                        ? 'bg-white border border-[#e6e0d6] text-[#1f1d1b] rounded-bl-none'
                                        : 'bg-[#fff0f3] border border-[#f5b7c2] text-[#1f1d1b] rounded-br-none'
                                    }`}
                                  >
                                    {m.text}
                                  </div>
                                </div>
                              );
                            })
                          )}

                          {showThirtySecWarning && (
                            <div className="bg-[#fff8eb] border border-[#f3d9b1] rounded-lg px-2.5 py-1.5 text-center">
                              <p className="text-[10px] font-bold text-[#8a5a00]">
                                시간이 얼마 남지 않았습니다. 서로 마음에 들면 연락처를 교환하세요
                              </p>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* 3. Post-Session Crush Selection & Mutual Matches */}
      {effectiveStatus === 'end' && (
        <div className="space-y-5 py-2">
          <div className="text-center space-y-2">
            <div className="w-12 h-12 bg-[#eef8f1] text-[#1c6b3b] rounded-full flex items-center justify-center mx-auto">
              <Award className="w-6 h-6" />
            </div>
            <h3 className="text-lg font-bold text-[#1f1d1b]">
              모든 로테이션이 완료되어 방이 종료되었습니다
            </h3>
            <p className="text-xs text-[#6b665f] max-w-md mx-auto leading-relaxed">
              {isTestRoom && myTestRole === 'observer'
                ? '모든 참가자의 1회 순환 매칭이 중복 없이 종료되었습니다. 남성/여성 참여 모드로 전환하면 호감 선택과 상호 매칭도 테스트할 수 있습니다.'
                : '대화했던 상대 중 마음에 드는 분을 최대 2명까지 선택하세요.'}
              {crushSecondsLeft > 0 && !(isTestRoom && myTestRole === 'observer') && (
                <span className="block mt-1 font-semibold text-[#1f1d1b] tabular-nums">
                  호감 선택 권장 시간: {formatMMSS(crushSecondsLeft)} 남음
                </span>
              )}
            </p>
          </div>

          {sessionPartners.length === 0 ? (
            <div className="bg-[#faf9f7] border border-[#e6e0d6] rounded-2xl p-6 text-center text-xs text-[#6b665f]">
              {isTestRoom && myTestRole === 'observer'
                ? '테스트 방 상단의 "시간 초기화"를 누르면 Round 1부터 다시 시뮬레이션을 실행할 수 있습니다.'
                : '이번 세션에서는 매칭된 대화 상대가 없었습니다. 다음 시간 정각 로테이션에 참여해 보세요.'}
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {sessionPartners.map((partner) => {
                  const isSelected = selectedCrushes.includes(partner.uid);
                  const isMutual = mutualMatchUids.includes(partner.uid);

                  return (
                    <div
                      key={partner.uid}
                      className={`p-3.5 sm:p-4 rounded-2xl border transition flex items-center justify-between gap-3 ${
                        isMutual
                          ? 'bg-[#eef8f1] border-[#a7dfc0]'
                          : isSelected
                          ? 'bg-[#fff0f3] border-[#e14b64]'
                          : 'bg-white border-[#e6e0d6]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => onSelectUser(partner.uid)}
                        className="flex items-center gap-3 min-w-0 flex-1 text-left min-h-[44px]"
                      >
                        <img
                          src={resolveUserPhotoUrl(partner)}
                          alt={`${partner.nickname} 프로필 사진`}
                          referrerPolicy="no-referrer"
                          onError={(e) => {
                            e.currentTarget.src = getUserAvatarUrl(partner.gender, partner.avatarIndex);
                          }}
                          className="w-11 h-11 rounded-full object-cover object-top border border-[#e6e0d6] shrink-0"
                        />
                        <div className="min-w-0">
                          <p className="font-bold text-sm text-[#1f1d1b] truncate">
                            {partner.nickname}
                          </p>
                          <p className="text-xs text-[#6b665f] tabular-nums">
                            {partner.birthYear}년생 · 프로필 보기
                          </p>
                        </div>
                      </button>

                      {onReportUser && (
                        <button
                          type="button"
                          disabled={reportedUids.includes(partner.uid)}
                          onClick={() =>
                            setReportingTarget({
                              uid: partner.uid,
                              nickname: partner.nickname,
                            })
                          }
                          className="min-h-[44px] min-w-[44px] rounded-full flex items-center justify-center bg-[#faf9f7] border border-[#e6e0d6] text-[#9e9991] hover:text-red-600 hover:border-red-200 disabled:opacity-40 transition shrink-0"
                          aria-label={`${partner.nickname} 불량이용자 신고`}
                          title="불량이용자 신고 (12시간 매칭제한)"
                        >
                          <Flag className="w-4 h-4" />
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => handleToggleCrush(partner.uid)}
                        className={`min-h-[44px] min-w-[44px] rounded-full flex items-center justify-center transition shrink-0 ${
                          isSelected
                            ? 'bg-[#e14b64] text-white'
                            : 'bg-[#f4f2ee] text-[#9e9991] hover:text-[#e14b64]'
                        }`}
                        aria-label={`${partner.nickname} 호감 선택`}
                      >
                        <Heart className={`w-4 h-4 ${isSelected ? 'fill-current' : ''}`} />
                      </button>
                    </div>
                  );
                })}
              </div>

              {reportingTarget && (
                <form
                  onSubmit={handleConfirmReportSubmit}
                  className="bg-red-50 border border-red-200 rounded-xl p-3.5 space-y-2.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-bold text-red-700">
                      {reportingTarget.nickname}님을 불량이용자로 신고합니다 (12시간 매칭제한)
                    </p>
                    <button
                      type="button"
                      onClick={() => setReportingTarget(null)}
                      className="text-red-500 hover:text-red-700 p-1 min-h-[32px] min-w-[32px]"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <select
                      value={reportReason}
                      onChange={(e) => setReportReason(e.target.value)}
                      className="flex-1 bg-white border border-red-200 rounded-xl px-3 py-2 text-base sm:text-xs text-[#1f1d1b]"
                    >
                      <option value="비매너 언행 / 불쾌한 대화">비매너 언행 / 불쾌한 대화</option>
                      <option value="욕설 및 모욕적 발언">욕설 및 모욕적 발언</option>
                      <option value="부적절한 홍보 및 도배">부적절한 홍보 및 도배</option>
                      <option value="불건전한 만남 유도">불건전한 만남 유도</option>
                    </select>
                    <button
                      type="submit"
                      disabled={submittingReport}
                      className="bg-red-600 hover:bg-red-700 text-white px-4 py-2 rounded-xl font-bold min-h-[44px] disabled:opacity-50"
                    >
                      {submittingReport ? '신고 처리 중...' : '신고 확정'}
                    </button>
                  </div>
                </form>
              )}

              <div className="text-center">
                <button
                  type="button"
                  onClick={handleSaveCrushes}
                  disabled={savingCrush}
                  className="w-full sm:w-auto bg-[#e14b64] hover:bg-[#c93b53] text-white px-7 py-3 rounded-xl font-bold text-sm transition min-h-[44px] disabled:opacity-50"
                >
                  {savingCrush ? '저장 중...' : `호감 선택 저장하기 (${selectedCrushes.length}/2)`}
                </button>
              </div>
            </>
          )}

          {mutualMatchUids.length > 0 && (
            <div className="bg-[#eef8f1] border border-[#b9e6cc] rounded-2xl p-5 space-y-3">
              <div className="flex items-center gap-2 text-[#1c6b3b] font-bold text-sm">
                <UserCheck className="w-5 h-5" />
                <span>상호 매칭 성공!</span>
              </div>
              <p className="text-xs text-[#1c6b3b] leading-relaxed">
                {isTestRoom
                  ? '테스트 봇과 상호 호감이 일치하여 매칭이 성사되었습니다!'
                  : '서로 호감을 선택하신 분과 매칭이 성사되었습니다. 내 매칭 성공 횟수에 반영되었습니다.'}
              </p>
              <div className="flex flex-wrap gap-2">
                {mutualMatchUids.map((uid) => {
                  const p = sessionPartners.find((item) => item.uid === uid);
                  if (!p) return null;
                  return (
                    <button
                      key={uid}
                      type="button"
                      onClick={() => onSelectUser(uid)}
                      className="bg-white border border-[#b9e6cc] px-3.5 py-2 rounded-xl text-xs font-bold text-[#1c6b3b] hover:bg-[#fafdfb] transition min-h-[44px]"
                    >
                      {p.nickname} ({p.birthYear}년생) 프로필 확인
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
