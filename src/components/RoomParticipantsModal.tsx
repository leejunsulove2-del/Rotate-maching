import React, { useEffect, useState } from 'react';
import { collection, limit, onSnapshot, query } from 'firebase/firestore';
import { Users, X } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type { Room, RoomParticipant } from '../types';
import { getUserAvatarUrl, resolveUserPhotoUrl } from '../utils/avatars';

interface RoomParticipantsModalProps {
  room: Room | null;
  isLocalPreview?: boolean;
  localParticipants?: RoomParticipant[];
  onClose: () => void;
  onSelectUser: (uid: string) => void;
}

export function RoomParticipantsModal({
  room,
  isLocalPreview = false,
  localParticipants,
  onClose,
  onSelectUser,
}: RoomParticipantsModalProps) {
  const [participants, setParticipants] = useState<RoomParticipant[]>([]);
  const [loading, setLoading] = useState(false);

  const hasLocalParticipants = Boolean(localParticipants);
  const roomId = room?.id || null;

  useEffect(() => {
    if (!roomId) {
      setParticipants([]);
      return;
    }

    if (localParticipants) {
      setParticipants(localParticipants);
      setLoading(false);
      return;
    }

    if (isLocalPreview) {
      setParticipants([]);
      return;
    }

    setLoading(true);
    const path = `rooms/${roomId}/participants`;
    const q = query(collection(db, 'rooms', roomId, 'participants'), limit(100));
    const unsub = onSnapshot(
      q,
      (snap) => {
        setLoading(false);
        const list = snap.docs
          .map((d) => d.data() as RoomParticipant)
          .sort((a, b) => a.joinedAt - b.joinedAt);
        setParticipants(list);
      },
      (err) => {
        setLoading(false);
        handleFirestoreError(err, OperationType.LIST, path);
      }
    );

    return unsub;
  }, [roomId, isLocalPreview, localParticipants]);

  if (!room) return null;

  const males = participants.filter((p) => p.gender === 'male');
  const females = participants.filter((p) => p.gender === 'female');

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
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-[#1f1d1b] truncate">{room.title}</h3>
            <p className="text-[11px] text-[#6b665f] tabular-nums">
              참가자 현황 · 남 {hasLocalParticipants || !isLocalPreview ? males.length : room.maleCount}명 / 여 {hasLocalParticipants || !isLocalPreview ? females.length : room.femaleCount}명
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[#6b665f] hover:bg-[#f4f2ee]"
            aria-label="닫기"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 max-h-[75dvh] overflow-y-auto space-y-3">
          {isLocalPreview && !hasLocalParticipants ? (
            <div className="py-8 text-center text-xs text-[#6b665f] space-y-1">
              <Users className="w-6 h-6 mx-auto text-[#9e9991]" />
              <p>Google 미연결 관리자 모드에서는 일반 방 실시간 참가자 상세 목록 조회가 제한됩니다.</p>
              <p>Google 관리자 계정을 연결하거나 테스트 방을 생성해 확인하세요.</p>
            </div>
          ) : loading ? (
            <div className="py-8 text-center text-xs text-[#6b665f]">
              참가자 목록을 불러오는 중...
            </div>
          ) : participants.length === 0 ? (
            <div className="py-8 text-center text-xs text-[#6b665f] space-y-1">
              <Users className="w-6 h-6 mx-auto text-[#9e9991]" />
              <p>아직 입장한 참가자가 없습니다.</p>
            </div>
          ) : (
            <div className="space-y-2">
              {participants.map((p) => (
                <button
                  key={p.uid}
                  type="button"
                  onClick={() => onSelectUser(p.uid)}
                  className="w-full min-h-[56px] flex items-center gap-3 p-3 rounded-xl border border-[#e6e0d6] bg-[#faf9f7] hover:bg-white transition text-left"
                >
                  <img
                    src={resolveUserPhotoUrl(p)}
                    alt={p.nickname}
                    referrerPolicy="no-referrer"
                    onError={(e) => {
                      e.currentTarget.src = getUserAvatarUrl(p.gender, p.avatarIndex);
                    }}
                    className="w-10 h-10 rounded-full object-cover object-top border border-[#e6e0d6] shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-bold text-[#1f1d1b] truncate">{p.nickname}</p>
                    <p className="text-[11px] text-[#6b665f] tabular-nums">
                      {p.birthYear}년생 · {p.gender === 'male' ? '남성' : '여성'} · 프로필 보기
                    </p>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
