import React, { useEffect, useState } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import { X, MapPin, Briefcase, Ruler, Wallet, Baby, Users, Heart, ShieldCheck } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type { UserProfile } from '../types';
import { getUserAvatarUrl, resolveUserPhotoUrl } from '../utils/avatars';
import { formatRemainingHHMM } from '../utils/rotation';

interface UserDetailModalProps {
  targetUid: string | null;
  localProfiles?: Record<string, UserProfile>;
  isAdmin?: boolean;
  onUnblockUser?: (uid: string) => Promise<void>;
  onClose: () => void;
}

export function UserDetailModal({
  targetUid,
  localProfiles,
  isAdmin = false,
  onUnblockUser,
  onClose,
}: UserDetailModalProps) {
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(false);
  const [useFallbackAvatar, setUseFallbackAvatar] = useState(false);
  const [unblocking, setUnblocking] = useState(false);

  useEffect(() => {
    if (!targetUid) {
      setProfile(null);
      return;
    }

    setUseFallbackAvatar(false);

    if (localProfiles && localProfiles[targetUid]) {
      setProfile(localProfiles[targetUid]);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);

    const fetchUser = async () => {
      const path = `users/${targetUid}`;
      try {
        const snap = await getDoc(doc(db, 'users', targetUid));
        if (!cancelled) {
          if (snap.exists()) {
            setProfile(snap.data() as UserProfile);
          } else {
            setProfile(null);
          }
        }
      } catch (err) {
        if (!cancelled) {
          handleFirestoreError(err, OperationType.GET, path);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    fetchUser();
    return () => {
      cancelled = true;
    };
  }, [targetUid, localProfiles]);

  if (!targetUid) return null;

  const avatarUrl = profile
    ? useFallbackAvatar
      ? getUserAvatarUrl(profile.gender, profile.avatarIndex)
      : resolveUserPhotoUrl(profile)
    : '';

  const isTargetBlocked = Boolean(profile && profile.blockedUntil > Date.now());
  const remainingStr =
    isTargetBlocked && profile ? formatRemainingHHMM(profile.blockedUntil - Date.now()) : '';

  const handleUnblock = async () => {
    if (!profile || !onUnblockUser || unblocking) return;
    setUnblocking(true);
    try {
      await onUnblockUser(profile.uid);
      setProfile((prev) =>
        prev
          ? {
              ...prev,
              blockedUntil: 0,
              blockReason: '',
              blockedByName: '',
              blockedByUid: '',
            }
          : null
      );
    } finally {
      setUnblocking(false);
    }
  };

  return (
    <div
      className="fixed inset-0 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4 z-50"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-t-3xl sm:rounded-2xl w-full max-w-md border border-[#e6e0d6] overflow-hidden pb-6 sm:pb-0"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="pt-3 sm:hidden">
          <div className="w-10 h-1 bg-[#d5cfc4] rounded-full mx-auto" />
        </div>
        <div className="flex items-center justify-between px-5 py-3 border-b border-[#e6e0d6]">
          <h3 className="text-sm font-bold text-[#1f1d1b]">상대방 프로필</h3>
          <button
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[#6b665f] hover:bg-[#f4f2ee] hover:text-[#1f1d1b] transition"
            aria-label="프로필 닫기"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {loading ? (
          <div className="p-10 text-center text-sm text-[#6b665f]">프로필 정보를 불러오는 중...</div>
        ) : !profile ? (
          <div className="p-10 text-center text-sm text-[#6b665f]">
            프로필 정보를 찾을 수 없습니다.
          </div>
        ) : (
          <div className="p-5 space-y-5 max-h-[82dvh] overflow-y-auto">
            <div className="flex items-center gap-4">
              <div className="w-24 h-28 rounded-2xl overflow-hidden border border-[#e6e0d6] bg-[#f8f6f3] shrink-0 flex items-center justify-center">
                <img
                  src={avatarUrl}
                  alt={`${profile.nickname} 프로필 사진`}
                  referrerPolicy="no-referrer"
                  onError={() => {
                    if (!useFallbackAvatar) setUseFallbackAvatar(true);
                  }}
                  className="w-full h-full object-cover object-top"
                />
              </div>

              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="text-lg font-bold text-[#1f1d1b] truncate">
                  {profile.nickname}
                </div>
                <div className="text-xs text-[#6b665f] flex items-center gap-1.5 tabular-nums">
                  <span>{profile.birthYear}년생</span>
                  <span aria-hidden="true">·</span>
                  <span>{profile.gender === 'male' ? '남성' : '여성'}</span>
                  <span aria-hidden="true">·</span>
                  <span>{profile.height}cm</span>
                </div>

                <div className="pt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#1f1d1b] tabular-nums">
                  <span className="inline-flex items-center gap-1">
                    <Users className="w-3.5 h-3.5 text-[#6b665f]" />
                    <span>로테이션 참여 <strong>{profile.participatedCount}</strong>회</span>
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Heart className="w-3.5 h-3.5 text-[#e14b64]" />
                    <span>매칭 성공 <strong>{profile.matchedCount}</strong>회</span>
                  </span>
                </div>
              </div>
            </div>

            {isAdmin && isTargetBlocked && (
              <div className="bg-[#fff0f3] border border-[#f5b7c2] rounded-xl p-3.5 flex items-center justify-between gap-3">
                <div className="text-xs text-[#8f2438] space-y-0.5 min-w-0">
                  <p className="font-bold">
                    {profile.blockedByName
                      ? `${profile.blockedByName}님의 신고로 매칭제한(남은시간 ${remainingStr})`
                      : `이용 정지 중 (남은시간 ${remainingStr})`}
                  </p>
                  {profile.blockReason && (
                    <p className="text-[11px] truncate">{profile.blockReason}</p>
                  )}
                </div>
                {onUnblockUser && (
                  <button
                    type="button"
                    disabled={unblocking}
                    onClick={handleUnblock}
                    className="bg-[#1c6b3b] hover:bg-[#15522d] text-white px-3 py-2 rounded-lg text-[11px] font-bold flex items-center gap-1 shrink-0 min-h-[40px] disabled:opacity-50"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>{unblocking ? '해제 중...' : '제한 즉시 해제'}</span>
                  </button>
                )}
              </div>
            )}

            <div className="bg-[#f8f6f3] rounded-xl p-3.5 border border-[#e6e0d6]">
              <p className="text-[11px] font-semibold text-[#6b665f] mb-1">인삿말</p>
              <p className="text-xs text-[#1f1d1b] leading-relaxed">
                {profile.bio || '등록된 인삿말이 없습니다.'}
              </p>
            </div>

            <div className="divide-y divide-[#f1eee9] border-t border-b border-[#e6e0d6] text-xs">
              <div className="py-2.5 flex items-center justify-between">
                <span className="text-[#6b665f] inline-flex items-center gap-1.5">
                  <Ruler className="w-3.5 h-3.5" /> 키
                </span>
                <span className="font-semibold text-[#1f1d1b] tabular-nums">{profile.height} cm</span>
              </div>
              <div className="py-2.5 flex items-center justify-between">
                <span className="text-[#6b665f] inline-flex items-center gap-1.5">
                  <Briefcase className="w-3.5 h-3.5" /> 직업
                </span>
                <span className="font-semibold text-[#1f1d1b]">{profile.job}</span>
              </div>
              <div className="py-2.5 flex items-center justify-between">
                <span className="text-[#6b665f] inline-flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5" /> 거주 지역
                </span>
                <span className="font-semibold text-[#1f1d1b]">{profile.region}</span>
              </div>
              <div className="py-2.5 flex items-center justify-between">
                <span className="text-[#6b665f] inline-flex items-center gap-1.5">
                  <Wallet className="w-3.5 h-3.5" /> 연봉
                </span>
                <span className="font-semibold text-[#1f1d1b]">{profile.salary}</span>
              </div>
              <div className="py-2.5 flex items-center justify-between">
                <span className="text-[#6b665f] inline-flex items-center gap-1.5">
                  <Baby className="w-3.5 h-3.5" /> 자녀 희망
                </span>
                <span className="font-semibold text-[#1f1d1b]">{profile.childrenPreference}</span>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
