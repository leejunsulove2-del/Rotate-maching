/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User as FirebaseUser } from 'firebase/auth';
import {
  collection,
  deleteDoc,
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
} from 'firebase/firestore';
import {
  Ban,
  Clock,
  FlaskConical,
  LogOut,
  Plus,
  RotateCcw,
  Shield,
  Sparkles,
  UserCheck,
  Users,
} from 'lucide-react';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from './firebase';
import type { Gender, Room, RoomParticipant, RoomStatus, UserProfile } from './types';
import { getDeterministicAvatarIndex, getUserAvatarUrl, resolveUserPhotoUrl } from './utils/avatars';
import { createBotPresetRoster, type BotPreset } from './utils/botSimulator';
import {
  buildAllowedBirthYears,
  computeGenderQuota,
  getEffectiveRoomStatus,
  getHourlyScheduledBlueprints,
  getKstDateString,
} from './utils/rotation';
import { ProfileModal } from './components/ProfileModal';
import { UserDetailModal } from './components/UserDetailModal';
import { AdminLoginModal, CreateRoomModal, CreateTestRoomModal } from './components/AdminModals';
import { RoomParticipantsModal } from './components/RoomParticipantsModal';
import { ActiveRoomView } from './components/ActiveRoomView';

function formatRemainingDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

const LOCAL_ADMIN_PREVIEW_PROFILE: UserProfile = {
  uid: 'admin-preview',
  nickname: '관리자 미리보기',
  birthYear: 1994,
  gender: 'male',
  bio: '관리자 기능 확인용 미리보기 프로필입니다.',
  height: 175,
  job: '운영자',
  region: '서울',
  salary: '비공개',
  childrenPreference: '서로 상의 후 결정',
  avatarIndex: 0,
  photoUrl: '',
  participatedCount: 0,
  matchedCount: 0,
  dailyJoinDate: '',
  dailyJoinCount: 0,
  blockedUntil: 0,
  blockReason: '',
};

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);

  const [isAdmin, setIsAdmin] = useState(false);
  const [hasFirestoreAdminAccess, setHasFirestoreAdminAccess] = useState(false);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [roomsLoading, setRoomsLoading] = useState(false);

  // Local Admin Rooms when Google login is omitted by Admin
  const [localAdminCustomRooms, setLocalAdminCustomRooms] = useState<Room[]>([]);
  const [localAdminStatusOverrides, setLocalAdminStatusOverrides] = useState<
    Record<string, RoomStatus>
  >({});
  const [localAdminDeletedIds, setLocalAdminDeletedIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('rot_deleted_auto_rooms');
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });
  const [confirmDeleteRoomId, setConfirmDeleteRoomId] = useState<string | null>(null);

  // Per-test-room Bot Rosters (for bot simulation & lobby counts)
  const [testRoomBots, setTestRoomBots] = useState<
    Record<string, { participants: RoomParticipant[]; profiles: Record<string, UserProfile> }>
  >({});

  const [filter, setFilter] = useState<'all' | 'live' | 'wait' | 'end'>('all');
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const [activeRoom, setActiveRoom] = useState<Room | null>(null);
  const [joiningRoomId, setJoiningRoomId] = useState<string | null>(null);

  // Modals
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [isFirstProfileSetup, setIsFirstProfileSetup] = useState(false);
  const [showAdminModal, setShowAdminModal] = useState(false);
  const [showCreateRoomModal, setShowCreateRoomModal] = useState(false);
  const [showCreateTestRoomModal, setShowCreateTestRoomModal] = useState(false);
  const [inspectingUid, setInspectingUid] = useState<string | null>(null);
  const [monitoringRoom, setMonitoringRoom] = useState<Room | null>(null);

  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const ensuredHourSlotRef = useRef<string>('');

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
    }, 3200);
  }, []);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // 1. Strict Firebase Auth Listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (fbUser) => {
      if (fbUser && !fbUser.emailVerified) {
        showToast('이메일 인증이 완료된 Google 계정만 이용할 수 있습니다.');
        signOut(auth).catch(() => {});
        setFirebaseUser(null);
        setUserProfile(null);
        setHasFirestoreAdminAccess(false);
        setAuthReady(true);
        return;
      }
      setFirebaseUser(fbUser);
      if (!fbUser) {
        setUserProfile(null);
        setActiveRoom(null);
        setRooms([]);
        setHasFirestoreAdminAccess(false);
      }
      setAuthReady(true);
    });
    return unsub;
  }, [showToast]);

  // Verify whether current Google user has Firestore admin privileges
  useEffect(() => {
    if (!authReady || !firebaseUser) {
      setHasFirestoreAdminAccess(false);
      return;
    }

    if (firebaseUser.email === 'leejunsulove2@gmail.com') {
      setHasFirestoreAdminAccess(true);
      return;
    }

    let cancelled = false;
    getDoc(doc(db, 'admins', firebaseUser.uid))
      .then((snap) => {
        if (!cancelled) {
          setHasFirestoreAdminAccess(snap.exists());
        }
      })
      .catch(() => {
        if (!cancelled) setHasFirestoreAdminAccess(false);
      });

    return () => {
      cancelled = true;
    };
  }, [authReady, firebaseUser]);

  // 2. Real-time User Profile Listener & Pending Round Penalty Check
  useEffect(() => {
    if (!authReady || !firebaseUser) return;

    setProfileLoading(true);
    const userPath = `users/${firebaseUser.uid}`;
    const unsub = onSnapshot(
      doc(db, 'users', firebaseUser.uid),
      async (snap) => {
        setProfileLoading(false);
        if (!snap.exists()) {
          setUserProfile(null);
          if (!isAdmin) {
            setIsFirstProfileSetup(true);
            setShowProfileModal(true);
          }
          return;
        }

        const profile = snap.data() as UserProfile;
        setUserProfile(profile);
        setIsFirstProfileSetup(false);

        if (
          profile.pendingRoundRoomId &&
          profile.pendingRoundEndTime &&
          profile.pendingRoundEndTime > 0 &&
          Date.now() > profile.pendingRoundEndTime &&
          profile.pendingRoundMessaged === false
        ) {
          const penaltyUntil = Math.max(
            profile.blockedUntil || 0,
            profile.pendingRoundEndTime + 24 * 60 * 60 * 1000
          );
          try {
            await updateDoc(doc(db, 'users', firebaseUser.uid), {
              blockedUntil: penaltyUntil,
              blockReason: `Round ${profile.pendingRoundNumber || 1} 미발화 불량이용자 처리 (1일 이용 제한)`,
              pendingRoundRoomId: '',
              pendingRoundNumber: 0,
              pendingRoundEndTime: 0,
              pendingRoundMessaged: true,
              updatedAt: serverTimestamp(),
            });
          } catch (err) {
            handleFirestoreError(err, OperationType.UPDATE, userPath);
          }
        }
      },
      (err) => {
        setProfileLoading(false);
        handleFirestoreError(err, OperationType.GET, userPath);
      }
    );

    return unsub;
  }, [authReady, firebaseUser, isAdmin]);

  // 3. Automatic Hourly Room Creation (88~00, 90~94, 90~96, 92~98, 96~00)
  // Creates both current-hour room and 1-hour-ahead room automatically each hour.
  const ensureHourlyRooms = useCallback(
    async (targetNowMs: number) => {
      if (!authReady || !firebaseUser?.emailVerified) return;

      const d = new Date(targetNowMs);
      const hourKey = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}-${d.getHours()}`;
      if (ensuredHourSlotRef.current === hourKey) return;
      ensuredHourSlotRef.current = hourKey;

      const deletedSet = new Set(localAdminDeletedIds);
      const blueprints = getHourlyScheduledBlueprints(targetNowMs);
      for (const bp of blueprints) {
        if (deletedSet.has(bp.id)) continue;
        const roomRef = doc(db, 'rooms', bp.id);
        const path = `rooms/${bp.id}`;
        try {
          const existing = await getDoc(roomRef);
          if (!existing.exists()) {
            await setDoc(roomRef, {
              id: bp.id,
              title: bp.title,
              startTime: bp.startTime,
              endTime: bp.endTime,
              minBirthYear: bp.minBirthYear,
              maxBirthYear: bp.maxBirthYear,
              allowedBirthYears: bp.allowedBirthYears,
              roundMinutes: bp.roundMinutes,
              status: bp.status,
              maleCount: 0,
              femaleCount: 0,
              isAutoScheduled: true,
              createdBy: 'system',
              createdAt: serverTimestamp(),
            });
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (!msg.includes('Missing or insufficient permissions')) {
            handleFirestoreError(err, OperationType.WRITE, path);
          }
        }
      }
    },
    [authReady, firebaseUser, localAdminDeletedIds]
  );

  useEffect(() => {
    if (!authReady || !firebaseUser) return;
    if (!userProfile && !(isAdmin && hasFirestoreAdminAccess)) return;
    ensureHourlyRooms(nowMs);
  }, [authReady, firebaseUser, userProfile, isAdmin, hasFirestoreAdminAccess, nowMs, ensureHourlyRooms]);

  // 4. Real-Time Rooms Listener (Authenticated users & Admins)
  useEffect(() => {
    if (!authReady || !firebaseUser) {
      setRooms([]);
      return;
    }

    const canListAllAsAdmin = isAdmin && hasFirestoreAdminAccess;

    if (!canListAllAsAdmin && !userProfile) {
      setRooms([]);
      return;
    }

    setRoomsLoading(true);
    const roomsPath = 'rooms';

    const q = canListAllAsAdmin
      ? query(collection(db, 'rooms'), orderBy('startTime', 'desc'), limit(100))
      : query(
          collection(db, 'rooms'),
          where('allowedBirthYears', 'array-contains', userProfile!.birthYear),
          limit(120)
        );

    const unsub = onSnapshot(
      q,
      (snap) => {
        setRoomsLoading(false);
        const list = snap.docs
          .map((d) => d.data() as Room)
          .sort((a, b) => b.startTime - a.startTime);
        setRooms(list);
      },
      (err) => {
        setRoomsLoading(false);
        handleFirestoreError(err, OperationType.LIST, roomsPath);
      }
    );

    return unsub;
  }, [authReady, firebaseUser, userProfile, isAdmin, hasFirestoreAdminAccess]);

  // Google Sign-In
  const handleGoogleLogin = async () => {
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      if (!cred.user.emailVerified) {
        await signOut(auth);
        showToast('이메일 인증된 Google 계정으로만 로그인할 수 있습니다.');
        return;
      }
      showToast('Google 계정 인증이 완료되었습니다.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : '로그인 중 오류가 발생했습니다.';
      if (!msg.includes('popup-closed-by-user')) {
        showToast('Google 로그인에 실패했습니다. 팝업 차단을 확인해 주세요.');
      }
    }
  };

  const handleLogout = async () => {
    await signOut(auth);
    setActiveRoom(null);
    setIsAdmin(false);
    showToast('로그아웃 되었습니다.');
  };

  // Save User Profile
  const handleSaveProfile = async (formData: {
    nickname: string;
    birthYear: number;
    gender: Gender;
    bio: string;
    height: number;
    job: string;
    region: string;
    salary: string;
    childrenPreference: string;
    photoUrl: string;
  }) => {
    if (!firebaseUser) return;

    const uid = firebaseUser.uid;
    const userRef = doc(db, 'users', uid);
    const privateRef = doc(db, 'users', uid, 'private', 'account');
    const avatarIndex = getDeterministicAvatarIndex(uid);
    const userPath = `users/${uid}`;

    try {
      const existingSnap = await getDoc(userRef);
      if (!existingSnap.exists()) {
        await setDoc(userRef, {
          uid,
          nickname: formData.nickname,
          birthYear: formData.birthYear,
          gender: formData.gender,
          bio: formData.bio,
          height: formData.height,
          job: formData.job,
          region: formData.region,
          salary: formData.salary,
          childrenPreference: formData.childrenPreference,
          avatarIndex,
          photoUrl: formData.photoUrl,
          participatedCount: 0,
          matchedCount: 0,
          dailyJoinDate: getKstDateString(),
          dailyJoinCount: 0,
          blockedUntil: 0,
          blockReason: '',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(userRef, {
          nickname: formData.nickname,
          birthYear: formData.birthYear,
          gender: formData.gender,
          bio: formData.bio,
          height: formData.height,
          job: formData.job,
          region: formData.region,
          salary: formData.salary,
          childrenPreference: formData.childrenPreference,
          avatarIndex,
          photoUrl: formData.photoUrl,
          updatedAt: serverTimestamp(),
        });
      }

      await setDoc(privateRef, {
        uid,
        email: firebaseUser.email || '',
        emailVerified: Boolean(firebaseUser.emailVerified),
        updatedAt: serverTimestamp(),
      });

      setShowProfileModal(false);
      setIsFirstProfileSetup(false);
      showToast('프로필이 저장되었습니다.');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, userPath);
    }
  };

  // Penalize inactivity (1-day block)
  const handlePenalizeInactivity = useCallback(
    async (reason: string) => {
      if (!firebaseUser) return;
      const uid = firebaseUser.uid;
      const path = `users/${uid}`;
      const blockUntil = Date.now() + 24 * 60 * 60 * 1000;
      try {
        await updateDoc(doc(db, 'users', uid), {
          blockedUntil: blockUntil,
          blockReason: reason.slice(0, 120),
          pendingRoundRoomId: '',
          pendingRoundNumber: 0,
          pendingRoundEndTime: 0,
          pendingRoundMessaged: true,
          updatedAt: serverTimestamp(),
        });
        setActiveRoom(null);
        showToast('라운드 내 미발화로 1일간 이용이 제한되었습니다.');
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      }
    },
    [firebaseUser, showToast]
  );

  // Admin: Reset own test block/daily quota
  const handleAdminResetSelfTestState = async () => {
    if (!firebaseUser || !userProfile || !hasFirestoreAdminAccess) return;
    const path = `users/${firebaseUser.uid}`;
    try {
      await updateDoc(doc(db, 'users', firebaseUser.uid), {
        blockedUntil: 0,
        blockReason: '',
        dailyJoinCount: 0,
        pendingRoundRoomId: '',
        pendingRoundNumber: 0,
        pendingRoundEndTime: 0,
        pendingRoundMessaged: true,
        updatedAt: serverTimestamp(),
      });
      showToast('테스트용 제재 및 일일 참여 횟수가 초기화되었습니다.');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  };

  // Join Room
  const handleEnterRoom = async (room: Room) => {
    // Test room entry for admin (works with or without Google login)
    if (isAdmin && room.id.startsWith('test-')) {
      setTestRoomBots((prev) => {
        if (prev[room.id]) return prev;
        return {
          ...prev,
          [room.id]: createBotPresetRoster('3x3', room.minBirthYear, room.maxBirthYear),
        };
      });
      setActiveRoom(room);
      return;
    }

    // Allow unauthenticated admin preview entry without Google login
    if (isAdmin && !firebaseUser) {
      setActiveRoom(room);
      return;
    }

    if (!firebaseUser || !firebaseUser.emailVerified) {
      showToast('Google 로그인 인증이 필요합니다.');
      await handleGoogleLogin();
      return;
    }

    if (!userProfile) {
      showToast('프로필을 등록하면 바로 방에 입장하여 테스트할 수 있습니다.');
      setIsFirstProfileSetup(true);
      setShowProfileModal(true);
      return;
    }

    if (userProfile.blockedUntil > Date.now()) {
      const remain = formatRemainingDuration(userProfile.blockedUntil - Date.now());
      showToast(`불량이용자 제재 중입니다. 해제까지 ${remain} 남았습니다.`);
      return;
    }

    const effStatus = getEffectiveRoomStatus(room, Date.now());
    if (effStatus === 'end') {
      const alreadySnap = await getDoc(
        doc(db, 'rooms', room.id, 'participants', firebaseUser.uid)
      );
      if (alreadySnap.exists()) {
        setActiveRoom(room);
        return;
      }
      showToast('이미 종료된 방에는 새로 입장할 수 없습니다.');
      return;
    }

    if (
      userProfile.birthYear < room.minBirthYear ||
      userProfile.birthYear > room.maxBirthYear
    ) {
      showToast(
        `참여 가능한 출생연도(${room.minBirthYear}~${room.maxBirthYear}년생)가 아닙니다.`
      );
      return;
    }

    setJoiningRoomId(room.id);
    const roomRef = doc(db, 'rooms', room.id);
    const userRef = doc(db, 'users', firebaseUser.uid);
    const participantRef = doc(db, 'rooms', room.id, 'participants', firebaseUser.uid);

    try {
      await runTransaction(db, async (tx) => {
        const [roomSnap, userSnap, partSnap] = await Promise.all([
          tx.get(roomRef),
          tx.get(userRef),
          tx.get(participantRef),
        ]);

        if (!roomSnap.exists()) {
          throw new Error('ROOM_NOT_FOUND');
        }
        if (!userSnap.exists()) {
          throw new Error('PROFILE_NOT_FOUND');
        }

        const latestRoom = roomSnap.data() as Room;
        const latestUser = userSnap.data() as UserProfile;

        if (latestUser.blockedUntil > Date.now()) {
          throw new Error('USER_BLOCKED');
        }

        if (partSnap.exists()) {
          return;
        }

        const todayKst = getKstDateString();
        const todayCount =
          latestUser.dailyJoinDate === todayKst ? latestUser.dailyJoinCount : 0;
        if (todayCount >= 5) {
          throw new Error('DAILY_LIMIT_REACHED');
        }

        const quota = computeGenderQuota(
          latestUser.gender,
          latestRoom.maleCount,
          latestRoom.femaleCount
        );
        if (!quota.canJoin) {
          throw new Error(
            latestUser.gender === 'male' ? 'MALE_QUOTA_BALANCED' : 'FEMALE_QUOTA_BALANCED'
          );
        }

        const roomUpdate =
          latestUser.gender === 'male'
            ? { maleCount: latestRoom.maleCount + 1 }
            : { femaleCount: latestRoom.femaleCount + 1 };

        tx.update(roomRef, roomUpdate);
        tx.set(participantRef, {
          uid: latestUser.uid,
          nickname: latestUser.nickname,
          birthYear: latestUser.birthYear,
          gender: latestUser.gender,
          avatarIndex: latestUser.avatarIndex,
          photoUrl: latestUser.photoUrl || '',
          joinedAt: Date.now(),
        });
        tx.update(userRef, {
          participatedCount: latestUser.participatedCount + 1,
          dailyJoinDate: todayKst,
          dailyJoinCount: todayCount + 1,
          updatedAt: serverTimestamp(),
        });
      });

      setActiveRoom(room);
      showToast(`'${room.title}'에 입장했습니다.`);
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'USER_BLOCKED') {
        showToast('불량이용자 제재 기간 동안에는 입장할 수 없습니다.');
      } else if (code === 'DAILY_LIMIT_REACHED') {
        showToast('하루 최대 참여 가능 로테이션 방 개수(5개)를 모두 사용했습니다.');
      } else if (code === 'MALE_QUOTA_BALANCED') {
        showToast('성비 균형 제한(+1명)으로 현재 남성 입장이 마감되었습니다. 여성 참가자가 늘어나면 입장 가능합니다.');
      } else if (code === 'FEMALE_QUOTA_BALANCED') {
        showToast('성비 균형 제한(+1명)으로 현재 여성 입장이 마감되었습니다. 남성 참가자가 늘어나면 입장 가능합니다.');
      } else if (code === 'ROOM_NOT_FOUND') {
        showToast('존재하지 않는 방입니다.');
      } else {
        handleFirestoreError(err, OperationType.WRITE, `rooms/${room.id}`);
      }
    } finally {
      setJoiningRoomId(null);
    }
  };

  // Sync test room bot roster & counts
  const handleSyncTestRoomBots = useCallback(
    (roomId: string, participants: RoomParticipant[], profiles: Record<string, UserProfile>) => {
      setTestRoomBots((prev) => ({
        ...prev,
        [roomId]: { participants, profiles },
      }));
    },
    []
  );

  // Admin: Create Custom or Test Room (works both with Google Admin Auth & without Google login)
  const handleAdminCreateRoom = async (data: {
    title: string;
    startTime: number;
    endTime: number;
    minBirthYear: number;
    maxBirthYear: number;
    roundMinutes: number;
    isTestRoom?: boolean;
    botPreset?: BotPreset;
  }) => {
    const prefix = data.isTestRoom ? 'test' : 'custom';
    const id = `${prefix}-${Date.now()}`;

    let initialRoster: { participants: RoomParticipant[]; profiles: Record<string, UserProfile> } | null = null;
    if (data.isTestRoom) {
      initialRoster = createBotPresetRoster(
        data.botPreset || '3x3',
        data.minBirthYear,
        data.maxBirthYear
      );
      setTestRoomBots((prev) => ({ ...prev, [id]: initialRoster! }));
    }

    if (!firebaseUser) {
      const localRoom: Room = {
        id,
        title: data.title,
        startTime: data.startTime,
        endTime: data.endTime,
        minBirthYear: data.minBirthYear,
        maxBirthYear: data.maxBirthYear,
        allowedBirthYears: buildAllowedBirthYears(data.minBirthYear, data.maxBirthYear),
        roundMinutes: data.roundMinutes,
        status: data.startTime <= Date.now() ? 'live' : 'wait',
        maleCount: initialRoster
          ? initialRoster.participants.filter((p) => p.gender === 'male').length
          : 0,
        femaleCount: initialRoster
          ? initialRoster.participants.filter((p) => p.gender === 'female').length
          : 0,
        isAutoScheduled: false,
        createdBy: 'admin-local',
      };
      setLocalAdminCustomRooms((prev) => [localRoom, ...prev]);
      setShowCreateRoomModal(false);
      setShowCreateTestRoomModal(false);
      if (data.isTestRoom) {
        setActiveRoom(localRoom);
        showToast('테스트 방이 생성되어 입장했습니다. 봇 채팅과 로테이션을 바로 확인해 보세요.');
      } else {
        showToast('새 방이 관리자 미리보기에 생성되었습니다.');
      }
      return;
    }

    if (!hasFirestoreAdminAccess) {
      showToast('현재 Google 계정에는 방 개설 권한이 없습니다. 관리자 Google 계정으로 로그인해 주세요.');
      return;
    }

    const path = `rooms/${id}`;
    const newRoom: Room = {
      id,
      title: data.title,
      startTime: data.startTime,
      endTime: data.endTime,
      minBirthYear: data.minBirthYear,
      maxBirthYear: data.maxBirthYear,
      allowedBirthYears: buildAllowedBirthYears(data.minBirthYear, data.maxBirthYear),
      roundMinutes: data.roundMinutes,
      status: data.startTime <= Date.now() ? 'live' : 'wait',
      maleCount: 0,
      femaleCount: 0,
      isAutoScheduled: false,
      createdBy: firebaseUser.uid,
    };

    try {
      await setDoc(doc(db, 'rooms', id), {
        ...newRoom,
        createdAt: serverTimestamp(),
      });
      setShowCreateRoomModal(false);
      setShowCreateTestRoomModal(false);
      if (data.isTestRoom) {
        setActiveRoom(newRoom);
        showToast('테스트 로테이션 방이 생성되어 입장했습니다!');
      } else {
        showToast('새 로테이션 방이 개설되었습니다.');
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
  };

  const handleAdminUpdateRoomStatus = async (roomId: string, status: RoomStatus) => {
    if (!firebaseUser) {
      setLocalAdminStatusOverrides((prev) => ({ ...prev, [roomId]: status }));
      showToast('미리보기 방 상태가 변경되었습니다.');
      return;
    }
    if (!hasFirestoreAdminAccess) {
      showToast('관리자 Google 계정으로 로그인해야 방 상태를 변경할 수 있습니다.');
      return;
    }
    const path = `rooms/${roomId}`;
    try {
      await updateDoc(doc(db, 'rooms', roomId), { status });
      showToast('방 상태가 변경되었습니다.');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  };

  const handleAdminDeleteRoom = async (roomId: string) => {
    setConfirmDeleteRoomId(null);

    if (roomId.startsWith('auto-')) {
      setLocalAdminDeletedIds((prev) => {
        const next = prev.includes(roomId) ? prev : [...prev, roomId];
        try {
          localStorage.setItem('rot_deleted_auto_rooms', JSON.stringify(next.slice(-100)));
        } catch {
          // ignore storage quota
        }
        return next;
      });
    }

    setTestRoomBots((prev) => {
      if (!prev[roomId]) return prev;
      const copy = { ...prev };
      delete copy[roomId];
      return copy;
    });

    if (activeRoom?.id === roomId) setActiveRoom(null);
    if (monitoringRoom?.id === roomId) setMonitoringRoom(null);

    if (!firebaseUser) {
      setLocalAdminCustomRooms((prev) => prev.filter((r) => r.id !== roomId));
      setLocalAdminDeletedIds((prev) => (prev.includes(roomId) ? prev : [...prev, roomId]));
      showToast('방이 삭제되었습니다.');
      return;
    }

    if (!hasFirestoreAdminAccess) {
      showToast('관리자 Google 계정으로 로그인해야 방을 삭제할 수 있습니다.');
      return;
    }
    const path = `rooms/${roomId}`;
    try {
      await deleteDoc(doc(db, 'rooms', roomId));
      showToast('방이 삭제되었습니다.');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  };

  // Combine Firestore rooms or Local Admin Preview rooms when Google login is omitted
  const isLocalAdminNoGoogle = Boolean(isAdmin && !firebaseUser);

  const localAdminRooms = useMemo<Room[]>(() => {
    if (!isLocalAdminNoGoogle) return [];
    const scheduled: Room[] = getHourlyScheduledBlueprints(nowMs).map((bp) => ({
      id: bp.id,
      title: bp.title,
      startTime: bp.startTime,
      endTime: bp.endTime,
      minBirthYear: bp.minBirthYear,
      maxBirthYear: bp.maxBirthYear,
      allowedBirthYears: bp.allowedBirthYears,
      roundMinutes: bp.roundMinutes,
      status: bp.status,
      maleCount: 0,
      femaleCount: 0,
      isAutoScheduled: true,
      createdBy: 'system',
    }));

    return [...localAdminCustomRooms, ...scheduled]
      .filter((r) => !localAdminDeletedIds.includes(r.id))
      .map((r) => {
        const botState = testRoomBots[r.id];
        const status = localAdminStatusOverrides[r.id] || r.status;
        if (botState) {
          return {
            ...r,
            status,
            maleCount: botState.participants.filter((p) => p.gender === 'male').length,
            femaleCount: botState.participants.filter((p) => p.gender === 'female').length,
          };
        }
        return { ...r, status };
      })
      .sort((a, b) => b.startTime - a.startTime);
  }, [
    isLocalAdminNoGoogle,
    nowMs,
    localAdminCustomRooms,
    localAdminDeletedIds,
    localAdminStatusOverrides,
    testRoomBots,
  ]);

  const effectiveSourceRooms = useMemo(() => {
    const base = isLocalAdminNoGoogle ? localAdminRooms : rooms;
    if (isLocalAdminNoGoogle) return base;
    return base.map((r) => {
      const botState = testRoomBots[r.id];
      if (!botState) return r;
      return {
        ...r,
        maleCount: Math.max(
          r.maleCount,
          botState.participants.filter((p) => p.gender === 'male').length
        ),
        femaleCount: Math.max(
          r.femaleCount,
          botState.participants.filter((p) => p.gender === 'female').length
        ),
      };
    });
  }, [isLocalAdminNoGoogle, localAdminRooms, rooms, testRoomBots]);

  const allBotProfiles = useMemo<Record<string, UserProfile>>(() => {
    const merged: Record<string, UserProfile> = {};
    Object.values(testRoomBots).forEach((entry) => {
      Object.assign(merged, entry.profiles);
    });
    return merged;
  }, [testRoomBots]);

  const isBlocked = Boolean(userProfile && userProfile.blockedUntil > nowMs);
  const blockRemainingStr =
    isBlocked && userProfile
      ? formatRemainingDuration(userProfile.blockedUntil - nowMs)
      : '';

  const todayKst = getKstDateString(nowMs);
  const todayUsedCount =
    userProfile && userProfile.dailyJoinDate === todayKst
      ? userProfile.dailyJoinCount
      : 0;

  const visibleRooms = useMemo(() => {
    const recentCutoff = isAdmin ? nowMs - 2 * 60 * 60 * 1000 : nowMs - 60 * 60 * 1000;
    const rankStatus = (s: RoomStatus) => (s === 'live' ? 0 : s === 'wait' ? 1 : 2);
    return effectiveSourceRooms
      .filter((r) => !r.isAutoScheduled || r.endTime >= recentCutoff)
      .filter((r) => {
        if (filter === 'all') return true;
        return getEffectiveRoomStatus(r, nowMs) === filter;
      })
      .sort((a, b) => {
        const sa = getEffectiveRoomStatus(a, nowMs);
        const sb = getEffectiveRoomStatus(b, nowMs);
        const ra = rankStatus(sa);
        const rb = rankStatus(sb);
        if (ra !== rb) return ra - rb;
        if (sa === 'wait') return a.startTime - b.startTime;
        return b.startTime - a.startTime;
      });
  }, [effectiveSourceRooms, filter, nowMs, isAdmin]);

  const adminCanViewAllRooms = Boolean(
    isLocalAdminNoGoogle || (firebaseUser && isAdmin && hasFirestoreAdminAccess)
  );

  return (
    <div className="min-h-screen flex flex-col bg-[#f8f6f3] text-[#1f1d1b]">
      {/* Toast */}
      {toastMessage && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 bg-[#1f1d1b] text-white px-5 py-3 rounded-full text-xs font-medium shadow-lg z-50 flex items-center gap-2 max-w-[90vw]">
          <Sparkles className="w-3.5 h-3.5 text-[#e14b64] shrink-0" />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* Header matching reference layout */}
      <header className="bg-white/95 backdrop-blur-sm border-b border-[#e6e0d6] sticky top-0 z-40">
        <div className="max-w-[920px] mx-auto px-3.5 sm:px-5 py-2.5 sm:py-3.5 flex items-center justify-between gap-2 sm:gap-3 min-h-[54px]">
          <button
            type="button"
            onClick={() => setActiveRoom(null)}
            className="flex items-center gap-1.5 font-extrabold text-base sm:text-lg tracking-tight text-[#1f1d1b] whitespace-nowrap shrink-0 min-h-[40px]"
          >
            <span>로테이션 라운지</span>
          </button>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {isAdmin ? (
              <div className="flex items-center gap-1.5 sm:gap-2">
                <span className="text-xs font-bold text-[#1c6b3b] hidden sm:inline">
                  관리자 모드
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setIsAdmin(false);
                    if (!firebaseUser) setActiveRoom(null);
                    showToast('관리자 모드가 해제되었습니다.');
                  }}
                  className="border border-[#e6e0d6] text-[#6b665f] hover:text-[#1f1d1b] px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-semibold min-h-[40px] whitespace-nowrap"
                >
                  관리자 아웃
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setShowAdminModal(true)}
                className="border border-[#e6e0d6] text-[#6b665f] hover:border-[#c9c1b4] hover:text-[#1f1d1b] px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-semibold transition min-h-[40px] whitespace-nowrap"
              >
                관리자
              </button>
            )}

            {firebaseUser && userProfile ? (
              <div className="flex items-center gap-1.5 sm:gap-2 bg-[#f4f2ee] px-2 sm:px-2.5 py-1 rounded-xl border border-[#e6e0d6] min-h-[40px]">
                <img
                  src={resolveUserPhotoUrl(userProfile)}
                  alt={userProfile.nickname}
                  referrerPolicy="no-referrer"
                  onError={(e) => {
                    e.currentTarget.src = getUserAvatarUrl(
                      userProfile.gender,
                      userProfile.avatarIndex
                    );
                  }}
                  className="w-7 h-7 rounded-full object-cover object-top border border-[#d5cfc4] shrink-0"
                />
                <div className="hidden sm:block text-left text-xs leading-tight">
                  <p className="font-bold">{userProfile.nickname}</p>
                  <p className="text-[#6b665f] text-[10px] tabular-nums">
                    {userProfile.birthYear}년생 · 참여 {userProfile.participatedCount}회 · 매칭 {userProfile.matchedCount}회
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setIsFirstProfileSetup(false);
                    setShowProfileModal(true);
                  }}
                  className="ml-0.5 text-[11px] underline text-[#6b665f] hover:text-[#1f1d1b] whitespace-nowrap px-1 py-1"
                >
                  프로필
                </button>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="p-1.5 text-[#6b665f] hover:text-[#e14b64]"
                  aria-label="로그아웃"
                  title="로그아웃"
                >
                  <LogOut className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : firebaseUser ? (
              <div className="flex items-center gap-1.5 sm:gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setIsFirstProfileSetup(true);
                    setShowProfileModal(true);
                  }}
                  className="bg-[#fff0f3] text-[#e14b64] px-3 py-2 rounded-xl text-xs font-semibold whitespace-nowrap min-h-[40px]"
                >
                  프로필 등록
                </button>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="bg-[#f4f2ee] border border-[#e6e0d6] text-[#1f1d1b] px-2.5 sm:px-3 py-2 rounded-xl text-xs font-semibold whitespace-nowrap min-h-[40px]"
                >
                  로그아웃
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={handleGoogleLogin}
                className="bg-white border border-[#d5cfc4] text-[#1f1d1b] hover:bg-[#faf9f7] px-3 sm:px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 sm:gap-2 transition whitespace-nowrap min-h-[40px]"
              >
                <span className="font-serif font-bold text-blue-600 text-sm">G</span>
                <span>Google 로그인</span>
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="max-w-[920px] mx-auto px-3.5 sm:px-5 pt-4 sm:pt-6 pb-16 sm:pb-14 flex-1 w-full">
        {activeRoom && (userProfile || isLocalAdminNoGoogle || (isAdmin && activeRoom.id.startsWith('test-'))) ? (
          <ActiveRoomView
            room={activeRoom}
            user={userProfile || LOCAL_ADMIN_PREVIEW_PROFILE}
            isAdmin={isAdmin}
            isLocalAdminPreview={isLocalAdminNoGoogle}
            testBotState={testRoomBots[activeRoom.id]}
            onSyncTestRoomBots={handleSyncTestRoomBots}
            onDeleteRoom={handleAdminDeleteRoom}
            onExit={() => setActiveRoom(null)}
            onSelectUser={(uid) => setInspectingUid(uid)}
            onPenalizeInactivity={handlePenalizeInactivity}
            onNotify={showToast}
          />
        ) : (
          <>
            {/* Hero Banner */}
            <section className="bg-white border border-[#e6e0d6] rounded-[18px] p-5 sm:p-7 mb-5 sm:mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 sm:gap-5">
              <div className="max-w-[560px]">
                <h1 className="text-xl sm:text-2xl font-bold tracking-tight mb-2 text-[#1f1d1b] text-balance">
                  매 시간 정각, 내 나이대에 맞춰 만나는 실시간 1:1 로테이션 소개팅
                </h1>
                <p className="text-[#6b665f] text-xs sm:text-sm leading-relaxed">
                  Google 인증 후 프로필을 등록하면 본인 출생연도에 맞는 로테이션 방만 열람할 수 있습니다. 성비 균형(+1명 제한)과 하루 5회 참여 제한으로 쾌적한 만남을 유지합니다.
                </p>
              </div>

              {!firebaseUser ? (
                <button
                  type="button"
                  onClick={handleGoogleLogin}
                  className="w-full sm:w-auto bg-[#e14b64] hover:bg-[#c93b53] text-white px-5 py-3.5 rounded-xl font-semibold text-sm whitespace-nowrap transition min-h-[44px]"
                >
                  Google로 시작하기
                </button>
              ) : !userProfile ? (
                <button
                  type="button"
                  onClick={() => {
                    setIsFirstProfileSetup(true);
                    setShowProfileModal(true);
                  }}
                  className="w-full sm:w-auto bg-[#e14b64] hover:bg-[#c93b53] text-white px-5 py-3.5 rounded-xl font-semibold text-sm whitespace-nowrap transition min-h-[44px]"
                >
                  프로필 등록하고 방 참여하기
                </button>
              ) : (
                <div className="flex sm:block items-center justify-between sm:text-right border-t sm:border-t-0 pt-3 sm:pt-0 border-[#f4f2ee] space-y-0 sm:space-y-1 text-xs">
                  <p className="text-[#6b665f]">오늘 참여한 로테이션 방</p>
                  <p className="text-lg sm:text-xl font-extrabold text-[#1f1d1b] tabular-nums">
                    {todayUsedCount} / 5개
                  </p>
                  <p className="text-[11px] text-[#6b665f] tabular-nums hidden sm:block">
                    내 출생연도: {userProfile.birthYear}년생
                  </p>
                </div>
              )}
            </section>

            {/* 1-Day Penalty Block Notice */}
            {isBlocked && userProfile && (
              <div className="bg-[#fff0f3] border border-[#f5b7c2] rounded-2xl p-4 sm:p-5 mb-5 sm:mb-6 flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-start gap-3">
                  <Ban className="w-5 h-5 text-[#e14b64] shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <h3 className="text-sm font-bold text-[#8f2438]">
                      불량이용자 이용 정지 안내 (1일 제한)
                    </h3>
                    <p className="text-xs text-[#8f2438] leading-relaxed">
                      {userProfile.blockReason || '로테이션 라운드 차례에 채팅을 입력하지 않아 1일간 방 입장이 제한되었습니다.'}
                    </p>
                  </div>
                </div>
                <div className="text-right tabular-nums">
                  <p className="text-[11px] text-[#8f2438]">해제까지 남은 시간</p>
                  <p className="text-lg font-extrabold text-[#e14b64]">{blockRemainingStr}</p>
                </div>
              </div>
            )}

            {/* Admin Controls */}
            {isAdmin && (
              <div className="bg-[#fff8eb] border border-[#f3d9b1] rounded-xl p-4 mb-5 sm:mb-6 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
                  <div className="flex items-center gap-2.5">
                    <Shield className="w-5 h-5 text-[#8a5a00] shrink-0" />
                    <div>
                      <h4 className="font-bold text-sm text-[#8a5a00]">관리자 전용 제어판</h4>
                      <p className="text-xs text-[#a37000]">
                        전체 연령대 로테이션 방을 조회·관리하거나 봇 테스트 방을 생성할 수 있습니다.
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:flex sm:flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowCreateTestRoomModal(true)}
                      className="w-full sm:w-auto justify-center bg-[#1f1d1b] hover:bg-[#33302d] text-white px-4 py-2.5 rounded-xl text-xs font-bold flex items-center gap-1.5 min-h-[44px]"
                    >
                      <FlaskConical className="w-4 h-4" />
                      <span>테스트 로테이션 방 만들기</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setShowCreateRoomModal(true)}
                      className="w-full sm:w-auto justify-center bg-[#8a5a00] hover:bg-[#704800] text-white px-4 py-2.5 rounded-xl text-xs font-bold flex items-center gap-1.5 min-h-[44px]"
                    >
                      <Plus className="w-4 h-4" />
                      <span>새 로테이션 방 만들기</span>
                    </button>

                    {hasFirestoreAdminAccess && userProfile && (
                      <button
                        type="button"
                        onClick={handleAdminResetSelfTestState}
                        className="w-full sm:w-auto justify-center bg-white border border-[#e6cfa3] text-[#8a5a00] hover:bg-[#fffdf8] px-3.5 py-2.5 rounded-xl text-xs font-bold flex items-center gap-1.5 min-h-[44px]"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>내 제재·횟수 초기화</span>
                      </button>
                    )}
                  </div>
                </div>

                {isLocalAdminNoGoogle && (
                  <div className="flex flex-wrap items-center justify-between gap-3 text-[11px] text-[#8a5a00] bg-white/80 rounded-lg px-3 py-2 border border-[#f3d9b1]">
                    <span>
                      Google 로그인을 생략한 관리자 모드입니다. 방 조회·생성·상태 변경 및 화면 미리보기가 가능하며, 실제 사용자 DB와 동기화하려면 Google 관리자 계정을 선택 연결할 수 있습니다.
                    </span>
                    <button
                      type="button"
                      onClick={handleGoogleLogin}
                      className="underline font-bold text-[#1f1d1b] whitespace-nowrap"
                    >
                      Google DB 동기화 연결
                    </button>
                  </div>
                )}

                {firebaseUser && !hasFirestoreAdminAccess && (
                  <p className="text-[11px] text-[#8a5a00] bg-white/70 rounded-lg px-3 py-2 border border-[#f3d9b1]">
                    현재 로그인된 Google 계정({firebaseUser.email})에는 관리자 데이터베이스 조회 권한이 없어 전체 방 대신 본인 연령대 방만 표시됩니다. 전체 방을 보려면 관리자 Google 계정으로 로그인해 주세요.
                  </p>
                )}
              </div>
            )}

            {/* Section Top & Status Filters */}
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div>
                <h2 className="text-lg font-bold text-[#1f1d1b]">
                  {adminCanViewAllRooms
                    ? '전체 로테이션 방 목록 (관리자)'
                    : userProfile
                    ? `${userProfile.birthYear}년생 참여 가능 로테이션 방`
                    : '매 시간 정기 로테이션 방'}
                </h2>
                {adminCanViewAllRooms ? (
                  <p className="text-xs text-[#6b665f] mt-0.5">
                    {isLocalAdminNoGoogle
                      ? '관리자 모드에서 정기 스케줄 및 테스트 방을 확인·관리하고 있습니다.'
                      : '관리자 권한으로 모든 연령대 방과 테스트 방을 실시간으로 확인하고 있습니다.'}
                  </p>
                ) : userProfile ? (
                  <p className="text-xs text-[#6b665f] mt-0.5">
                    보안 및 매칭 정책상 본인 출생연도에 해당하는 방만 표시됩니다.
                  </p>
                ) : null}
              </div>

              <div className="flex gap-1.5 flex-wrap">
                {(
                  [
                    { key: 'all', label: '전체' },
                    { key: 'live', label: '진행중' },
                    { key: 'wait', label: '대기중' },
                    { key: 'end', label: '종료됨' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setFilter(tab.key)}
                    className={`px-3.5 py-1.5 rounded-full text-xs font-semibold border transition min-h-[36px] ${
                      filter === tab.key
                        ? 'bg-[#1f1d1b] border-[#1f1d1b] text-white'
                        : 'bg-white border-[#e6e0d6] text-[#6b665f] hover:text-[#1f1d1b]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Auth Gate or Room List */}
            {!authReady || profileLoading ? (
              <div className="bg-white border border-[#e6e0d6] rounded-2xl p-10 text-center text-sm text-[#6b665f]">
                계정 및 로테이션 방 정보를 확인하고 있습니다...
              </div>
            ) : !firebaseUser && !isAdmin ? (
              <div className="bg-white border border-[#e6e0d6] rounded-2xl p-10 text-center space-y-4">
                <div className="w-12 h-12 rounded-full bg-[#fff0f3] text-[#e14b64] flex items-center justify-center mx-auto">
                  <UserCheck className="w-6 h-6" />
                </div>
                <div className="space-y-1.5">
                  <h3 className="text-base font-bold text-[#1f1d1b]">
                    Google 로그인 후 내 나이대 방을 확인하세요
                  </h3>
                  <p className="text-xs text-[#6b665f] max-w-md mx-auto leading-relaxed">
                    실제 이용자 보호 및 출생연도·성비 검증을 위해 인증된 Google 계정 로그인 후 본인 연령대의 로테이션 방만 확인할 수 있습니다.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleGoogleLogin}
                  className="bg-[#1f1d1b] hover:bg-[#e14b64] text-white px-6 py-3 rounded-xl text-xs font-bold transition min-h-[44px]"
                >
                  Google 계정으로 로그인하기
                </button>
              </div>
            ) : !userProfile && !adminCanViewAllRooms ? (
              <div className="bg-white border border-[#e6e0d6] rounded-2xl p-10 text-center space-y-4">
                <h3 className="text-base font-bold text-[#1f1d1b]">프로필 등록이 필요합니다</h3>
                <p className="text-xs text-[#6b665f]">
                  출생연도, 성별, 키, 직업, 지역 등 기본 정보를 등록하면 해당하는 로테이션 방이 즉시 표시됩니다.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setIsFirstProfileSetup(true);
                    setShowProfileModal(true);
                  }}
                  className="bg-[#e14b64] text-white px-6 py-3 rounded-xl text-xs font-bold min-h-[44px]"
                >
                  프로필 입력하기
                </button>
              </div>
            ) : !isLocalAdminNoGoogle && roomsLoading ? (
              <div className="bg-white border border-[#e6e0d6] rounded-2xl p-10 text-center text-sm text-[#6b665f]">
                실시간 로테이션 방 목록을 불러오는 중...
              </div>
            ) : visibleRooms.length === 0 ? (
              <div className="bg-white border border-[#e6e0d6] rounded-2xl p-10 text-center space-y-2">
                <p className="text-sm font-bold text-[#1f1d1b]">
                  선택하신 조건에 해당하는 방이 없습니다
                </p>
                <p className="text-xs text-[#6b665f]">
                  88~00년생, 90~94년생, 90~96년생, 92~98년생, 96~00년생 방이 매 시간 정각(1시간 전 미리 개방)마다 자동 갱신됩니다.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {visibleRooms.map((room) => {
                  const effStatus = getEffectiveRoomStatus(room, nowMs);
                  const isEnded = effStatus === 'end';
                  const isTestRoom = room.id.startsWith('test-');
                  const startStr = new Date(room.startTime).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  });
                  const endStr = new Date(room.endTime).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  });

                  const quota = userProfile
                    ? computeGenderQuota(
                        userProfile.gender,
                        room.maleCount,
                        room.femaleCount
                      )
                    : { canJoin: true };
                  const maleMaxAllowed = Math.max(2, room.femaleCount + 1);
                  const femaleMaxAllowed = Math.max(2, room.maleCount + 1);
                  const maleProgressPct =
                    room.maleCount === 0
                      ? 0
                      : Math.min(100, Math.round((room.maleCount / maleMaxAllowed) * 100));
                  const femaleProgressPct =
                    room.femaleCount === 0
                      ? 0
                      : Math.min(100, Math.round((room.femaleCount / femaleMaxAllowed) * 100));

                  return (
                    <article
                      key={room.id}
                      className="bg-white border border-[#e6e0d6] rounded-2xl p-4 sm:p-5 flex flex-col justify-between gap-4"
                    >
                      <div>
                        <div className="flex items-start justify-between gap-3 mb-2">
                          <div className="min-w-0">
                            {isTestRoom && (
                              <p className="text-[11px] font-bold text-[#e14b64] mb-0.5">
                                테스트 전용 방
                              </p>
                            )}
                            <h3 className="font-bold text-base leading-snug text-[#1f1d1b]">
                              {room.title}
                            </h3>
                          </div>
                          <span
                            className={`text-xs font-bold whitespace-nowrap tabular-nums ${
                              effStatus === 'live'
                                ? 'text-[#1c6b3b]'
                                : effStatus === 'wait'
                                ? 'text-[#8a5a00]'
                                : 'text-[#66625c]'
                            }`}
                          >
                            {effStatus === 'live'
                              ? '진행중'
                              : effStatus === 'wait'
                              ? '대기중'
                              : '종료됨'}
                          </span>
                        </div>

                        <ul className="text-xs text-[#6b665f] space-y-1.5 mt-3">
                          <li className="flex items-center gap-1.5 tabular-nums">
                            <Clock className="w-3.5 h-3.5 text-[#8c857b] shrink-0" />
                            <span>
                              운영 시간:{' '}
                              <strong className="text-[#1f1d1b]">
                                {startStr} ~ {endStr}
                              </strong>
                            </span>
                          </li>
                          <li className="flex items-center gap-1.5 tabular-nums">
                            <Users className="w-3.5 h-3.5 text-[#8c857b] shrink-0" />
                            <span>
                              참여 대상:{' '}
                              <strong className="text-[#1f1d1b]">
                                {room.minBirthYear}년생 ~ {room.maxBirthYear}년생
                              </strong>
                            </span>
                          </li>
                          <li className="flex items-center gap-1.5 tabular-nums">
                            <Sparkles className="w-3.5 h-3.5 text-[#8c857b] shrink-0" />
                            <span>
                              로테이션:{' '}
                              <strong className="text-[#1f1d1b]">
                                {room.roundMinutes}분마다 1:1 전환 (중복 없음)
                              </strong>
                            </span>
                          </li>
                        </ul>
                      </div>

                      <div className="space-y-3">
                        {/* Gender balance background progress bar (blue left for male, rose right for female; empty when 0) */}
                        <div className="relative overflow-hidden bg-[#f4f2ee] rounded-xl px-3.5 py-2.5 text-xs flex justify-between items-center tabular-nums border border-[#e6e0d6]/60">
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
                          <span className="relative z-10 flex-1 text-left">
                            남 <strong className={room.maleCount > 0 ? 'text-blue-700' : ''}>{room.maleCount}</strong>/{maleMaxAllowed}명
                          </span>
                          <span className="relative z-10 text-[#d5cfc4] px-2">|</span>
                          <span className="relative z-10 flex-1 text-right">
                            여 <strong className={room.femaleCount > 0 ? 'text-[#c93b53]' : ''}>{room.femaleCount}</strong>/{femaleMaxAllowed}명
                          </span>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleEnterRoom(room)}
                          disabled={(!isTestRoom && isBlocked) || joiningRoomId === room.id}
                          className={`w-full py-2.5 rounded-xl text-sm font-semibold transition min-h-[44px] ${
                            !isTestRoom && isBlocked
                              ? 'bg-[#f2f1ef] text-[#9e9991] cursor-not-allowed'
                              : isAdmin && isTestRoom
                              ? 'bg-[#1f1d1b] text-white hover:bg-[#e14b64]'
                              : isEnded
                              ? 'bg-[#f4f2ee] text-[#1f1d1b] hover:bg-[#e6e0d6]'
                              : !quota.canJoin
                              ? 'bg-[#fff8eb] text-[#8a5a00] hover:bg-[#ffedcc]'
                              : 'bg-[#fff0f3] text-[#e14b64] hover:bg-[#e14b64] hover:text-white'
                          }`}
                        >
                          {joiningRoomId === room.id
                            ? '입장 확인 중...'
                            : isAdmin && isTestRoom
                            ? '테스트 방 입장 (봇 시뮬레이션)'
                            : isLocalAdminNoGoogle
                            ? '관리자 화면 미리보기 입장'
                            : isBlocked
                            ? '1일 이용 정지 중'
                            : isEnded
                            ? '참여 내역 / 매칭 결과 확인'
                            : !userProfile
                            ? '프로필 등록 후 입장 테스트하기'
                            : !quota.canJoin
                            ? `${userProfile.gender === 'male' ? '남성' : '여성'} 성비 균형 대기 (상대 성별 입장 시 개방)`
                            : '입장하기'}
                        </button>

                        {isAdmin && (
                          <div className="flex flex-wrap gap-1.5 pt-2 border-t border-[#f4f2ee]">
                            <button
                              type="button"
                              onClick={() => setMonitoringRoom(room)}
                              className="bg-[#f4f2ee] text-[#1f1d1b] px-3 py-2 rounded-lg text-xs font-semibold hover:bg-[#e6e0d6] min-h-[40px]"
                            >
                              참가자 보기
                            </button>
                            {effStatus !== 'live' && (
                              <button
                                type="button"
                                onClick={() => handleAdminUpdateRoomStatus(room.id, 'live')}
                                className="flex-1 bg-[#eef8f1] text-[#1c6b3b] py-2 rounded-lg text-xs font-bold hover:bg-[#d8f3df] min-h-[40px]"
                              >
                                진행중 전환
                              </button>
                            )}
                            {effStatus !== 'end' && (
                              <button
                                type="button"
                                onClick={() => handleAdminUpdateRoomStatus(room.id, 'end')}
                                className="flex-1 bg-[#fff8eb] text-[#8a5a00] py-2 rounded-lg text-xs font-bold hover:bg-[#ffedcc] min-h-[40px]"
                              >
                                조기 종료
                              </button>
                            )}
                            {confirmDeleteRoomId === room.id ? (
                              <div className="flex items-center gap-1 bg-red-50 border border-red-200 rounded-lg px-2 py-1 min-h-[40px]">
                                <button
                                  type="button"
                                  onClick={() => handleAdminDeleteRoom(room.id)}
                                  className="bg-red-600 text-white px-2.5 py-1 rounded text-[11px] font-bold min-h-[32px]"
                                >
                                  삭제 확인
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteRoomId(null)}
                                  className="text-[#6b665f] px-2 py-1 text-[11px] font-semibold min-h-[32px]"
                                >
                                  취소
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteRoomId(room.id)}
                                className="bg-red-50 text-red-600 px-3 py-2 rounded-lg text-xs font-bold hover:bg-red-100 min-h-[40px]"
                              >
                                삭제
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </>
        )}
      </main>

      {/* Profile Registration / Edit Modal */}
      <ProfileModal
        isOpen={showProfileModal}
        isFirstSetup={isFirstProfileSetup}
        initialProfile={userProfile}
        googlePhotoUrl={firebaseUser?.photoURL || null}
        userUid={firebaseUser?.uid || ''}
        onSave={handleSaveProfile}
        onClose={() => setShowProfileModal(false)}
        onNotify={showToast}
      />

      {/* Other User Detail Profile Modal */}
      <UserDetailModal
        targetUid={inspectingUid}
        localProfiles={allBotProfiles}
        onClose={() => setInspectingUid(null)}
      />

      {/* Admin Room Participants Monitoring Modal */}
      <RoomParticipantsModal
        room={monitoringRoom}
        isLocalPreview={isLocalAdminNoGoogle}
        localParticipants={
          monitoringRoom && testRoomBots[monitoringRoom.id]
            ? testRoomBots[monitoringRoom.id].participants
            : undefined
        }
        onClose={() => setMonitoringRoom(null)}
        onSelectUser={(uid) => setInspectingUid(uid)}
      />

      {/* Admin Access Code Modal (Does NOT force Google Login) */}
      <AdminLoginModal
        isOpen={showAdminModal}
        onClose={() => setShowAdminModal(false)}
        onSuccess={() => {
          setIsAdmin(true);
          setShowAdminModal(false);
          showToast('관리자 모드가 활성화되었습니다. 전체 로테이션 방을 확인할 수 있습니다.');
        }}
        onNotify={showToast}
      />

      {/* Admin Create Room Modal */}
      <CreateRoomModal
        isOpen={showCreateRoomModal}
        onClose={() => setShowCreateRoomModal(false)}
        onCreate={handleAdminCreateRoom}
        onNotify={showToast}
      />

      {/* Admin Create Test Room Modal */}
      <CreateTestRoomModal
        isOpen={showCreateTestRoomModal}
        onClose={() => setShowCreateTestRoomModal(false)}
        onCreate={handleAdminCreateRoom}
        onNotify={showToast}
      />
    </div>
  );
}
