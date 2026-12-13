import React, { useEffect, useState } from 'react';
import type { BotPreset } from '../utils/botSimulator';
import { AGE_BANDS } from '../utils/rotation';

interface AdminLoginModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  onNotify: (msg: string) => void;
}

export function AdminLoginModal({
  isOpen,
  onClose,
  onSuccess,
  onNotify,
}: AdminLoginModalProps) {
  const [codeInput, setCodeInput] = useState('');
  const [failCount, setFailCount] = useState(0);
  const [lockoutUntil, setLockoutUntil] = useState(0);

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const now = Date.now();
    if (lockoutUntil > now) {
      const remaining = Math.ceil((lockoutUntil - now) / 1000);
      onNotify(`연속 오입력으로 인해 ${remaining}초 후에 다시 시도할 수 있습니다.`);
      return;
    }

    const expected = import.meta.env.VITE_ADMIN_ACCESS_CODE || '';
    if (!expected) {
      onNotify('환경 변수(VITE_ADMIN_ACCESS_CODE)가 설정되지 않았습니다.');
      return;
    }

    if (codeInput.trim() === expected) {
      setCodeInput('');
      setFailCount(0);
      onSuccess();
    } else {
      const nextFails = failCount + 1;
      setFailCount(nextFails);
      if (nextFails >= 5) {
        setLockoutUntil(Date.now() + 30000);
        onNotify('5회 연속 오입력으로 30초 동안 입력이 제한됩니다.');
      } else {
        onNotify(`관리자 접속 코드가 일치하지 않습니다. (${nextFails}/5)`);
      }
    }
  };

  return (
    <div className="fixed inset-0 bg-black/45 flex items-end sm:items-center justify-center p-0 sm:p-4 z-50">
      <div className="bg-white rounded-t-3xl sm:rounded-2xl p-5 sm:p-6 pb-8 sm:pb-6 w-full max-w-sm border border-[#e6e0d6]">
        <div className="w-10 h-1 bg-[#d5cfc4] rounded-full mx-auto mb-3 sm:hidden" />
        <h3 className="text-lg font-bold text-[#1f1d1b] mb-1">관리자 로그인</h3>
        <p className="text-xs text-[#6b665f] mb-4 leading-relaxed">
          환경 변수에 설정된 관리자 접속 코드를 입력하세요. 5회 연속 실패 시 30초간 입력이 제한됩니다.
        </p>

        <form onSubmit={handleSubmit} className="space-y-3">
          <input
            type="password"
            value={codeInput}
            onChange={(e) => setCodeInput(e.target.value)}
            placeholder="관리자 접속 코드"
            className="w-full p-3 border border-[#d5cfc4] rounded-xl text-base sm:text-xs bg-white focus:outline-none focus:border-[#1f1d1b]"
            autoComplete="off"
            autoFocus
            required
          />

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                setCodeInput('');
                onClose();
              }}
              className="bg-[#f4f2ee] px-4 py-2.5 rounded-xl text-xs font-semibold text-[#1f1d1b] min-h-[44px]"
            >
              취소
            </button>
            <button
              type="submit"
              className="bg-[#1f1d1b] text-white px-4 py-2.5 rounded-xl text-xs font-bold min-h-[44px]"
            >
              확인
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface CreateRoomModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCreate: (data: {
    title: string;
    startTime: number;
    endTime: number;
    minBirthYear: number;
    maxBirthYear: number;
    roundMinutes: number;
    isTestRoom?: boolean;
  }) => Promise<void>;
  onNotify: (msg: string) => void;
}

export function CreateRoomModal({
  isOpen,
  onClose,
  onCreate,
  onNotify,
}: CreateRoomModalProps) {
  const [title, setTitle] = useState('');
  const [bandId, setBandId] = useState<string>(AGE_BANDS[0].id);
  const [startStr, setStartStr] = useState('');
  const [endStr, setEndStr] = useState('');
  const [roundMinutes, setRoundMinutes] = useState(5);
  const [submitting, setSubmitting] = useState(false);

  if (!isOpen) return null;

  const selectedBand = AGE_BANDS.find((b) => b.id === bandId) || AGE_BANDS[0];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const startMs = new Date(startStr).getTime();
    const endMs = new Date(endStr).getTime();

    if (!title.trim() || title.trim().length < 2) {
      onNotify('방 제목을 2자 이상 입력해 주세요.');
      return;
    }
    if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) {
      onNotify('종료 일시는 시작 일시보다 이후여야 합니다.');
      return;
    }

    setSubmitting(true);
    try {
      await onCreate({
        title: title.trim(),
        startTime: startMs,
        endTime: endMs,
        minBirthYear: selectedBand.minBirthYear,
        maxBirthYear: selectedBand.maxBirthYear,
        roundMinutes: Number(roundMinutes),
        isTestRoom: false,
      });
      setTitle('');
      setStartStr('');
      setEndStr('');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/45 flex items-end sm:items-center justify-center p-0 sm:p-4 z-50">
      <div className="bg-white rounded-t-3xl sm:rounded-2xl p-5 sm:p-6 pb-8 sm:pb-6 w-full max-w-md border border-[#e6e0d6] max-h-[92dvh] overflow-y-auto">
        <div className="w-10 h-1 bg-[#d5cfc4] rounded-full mx-auto mb-3 sm:hidden" />
        <h3 className="text-lg font-bold text-[#1f1d1b] mb-1">새 로테이션 방 만들기</h3>
        <p className="text-xs text-[#6b665f] mb-4">
          성비 균형(+1명 제한) 규칙이 자동 적용되는 커스텀 로테이션 방을 개설합니다.
        </p>

        <form onSubmit={handleSubmit} className="space-y-3.5 text-xs">
          <div>
            <label className="block font-semibold mb-1">방 제목</label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={80}
              placeholder="예: 주말 특별 88~00년생 로테이션 라운지"
              className="w-full p-2.5 border border-[#d5cfc4] rounded-xl text-base sm:text-xs bg-white"
              required
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold mb-1">참여 출생연도 대역</label>
              <select
                value={bandId}
                onChange={(e) => setBandId(e.target.value)}
                className="w-full p-2.5 border border-[#d5cfc4] rounded-xl text-base sm:text-xs bg-white"
              >
                {AGE_BANDS.map((band) => (
                  <option key={band.id} value={band.id}>
                    {band.label} ({band.minBirthYear}~{band.maxBirthYear})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">1라운드 시간(분)</label>
              <input
                type="number"
                value={roundMinutes}
                onChange={(e) => setRoundMinutes(Number(e.target.value))}
                min={1}
                max={30}
                className="w-full p-2.5 border border-[#d5cfc4] rounded-xl text-base sm:text-xs bg-white tabular-nums"
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold mb-1">시작 일시</label>
              <input
                type="datetime-local"
                value={startStr}
                onChange={(e) => setStartStr(e.target.value)}
                className="w-full p-2.5 border border-[#d5cfc4] rounded-xl text-base sm:text-xs bg-white"
                required
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">종료 일시</label>
              <input
                type="datetime-local"
                value={endStr}
                onChange={(e) => setEndStr(e.target.value)}
                className="w-full p-2.5 border border-[#d5cfc4] rounded-xl text-base sm:text-xs bg-white"
                required
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="bg-[#f4f2ee] px-4 py-2.5 rounded-xl font-semibold text-[#1f1d1b] min-h-[44px]"
            >
              취소
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="bg-[#e14b64] text-white px-5 py-2.5 rounded-xl font-bold min-h-[44px] disabled:opacity-50"
            >
              {submitting ? '생성 중...' : '방 개설하기'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface CreateTestRoomModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCreate: (data: {
    title: string;
    startTime: number;
    endTime: number;
    minBirthYear: number;
    maxBirthYear: number;
    roundMinutes: number;
    isTestRoom: boolean;
    botPreset: BotPreset;
  }) => Promise<void>;
  onNotify: (msg: string) => void;
}

export function CreateTestRoomModal({
  isOpen,
  onClose,
  onCreate,
  onNotify,
}: CreateTestRoomModalProps) {
  const [title, setTitle] = useState('');
  const [startMode, setStartMode] = useState<'now' | 'wait15s' | 'wait30s'>('now');
  const [roundMinutes, setRoundMinutes] = useState(1);
  const [durationMinutes, setDurationMinutes] = useState(5);
  const [ageScope, setAgeScope] = useState<string>('all');
  const [botPreset, setBotPreset] = useState<BotPreset>('3x3');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (isOpen) {
      const hhmm = new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      });
      setTitle(`[테스트] 봇 로테이션 채팅 점검 방 (${hhmm})`);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || title.trim().length < 2) {
      onNotify('테스트 방 제목을 2자 이상 입력해 주세요.');
      return;
    }

    const now = Date.now();
    const waitMs = startMode === 'now' ? 0 : startMode === 'wait15s' ? 15 * 1000 : 30 * 1000;
    const startTime = now + waitMs;
    const endTime = startTime + Number(durationMinutes) * 60 * 1000;

    let minBirthYear = 1988;
    let maxBirthYear = 2000;
    if (ageScope !== 'all') {
      const band = AGE_BANDS.find((b) => b.id === ageScope);
      if (band) {
        minBirthYear = band.minBirthYear;
        maxBirthYear = band.maxBirthYear;
      }
    } else {
      minBirthYear = 1985;
      maxBirthYear = 2005;
    }

    setSubmitting(true);
    try {
      await onCreate({
        title: title.trim(),
        startTime,
        endTime,
        minBirthYear,
        maxBirthYear,
        roundMinutes: Number(roundMinutes),
        isTestRoom: true,
        botPreset,
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/45 flex items-end sm:items-center justify-center p-0 sm:p-4 z-50">
      <div className="bg-white rounded-t-3xl sm:rounded-2xl p-5 sm:p-6 pb-8 sm:pb-6 w-full max-w-md border border-[#e6e0d6] max-h-[92dvh] overflow-y-auto">
        <div className="w-10 h-1 bg-[#d5cfc4] rounded-full mx-auto mb-3 sm:hidden" />
        <h3 className="text-lg font-bold text-[#1f1d1b] mb-1">테스트 로테이션 방 만들기</h3>
        <p className="text-xs text-[#6b665f] mb-4 leading-relaxed">
          봇 참가자를 입장시켜 1:1 상호 채팅, 라운드 로테이션, 성비 균형(+1명), 호감 매칭까지 한 번에 검증할 수 있는 테스트 방을 생성합니다.
        </p>

        <form onSubmit={handleSubmit} className="space-y-3.5 text-xs">
          <div>
            <label className="block font-semibold mb-1">테스트 방 제목</label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={80}
              className="w-full p-2.5 border border-[#d5cfc4] rounded-xl text-base sm:text-xs bg-white"
              required
            />
          </div>

          <div>
            <label className="block font-semibold mb-1">테스트 봇 초기 입장 구성</label>
            <select
              value={botPreset}
              onChange={(e) => setBotPreset(e.target.value as BotPreset)}
              className="w-full p-2.5 border border-[#d5cfc4] rounded-xl text-base sm:text-xs bg-white"
            >
              <option value="3x3">남 3명 · 여 3명 봇 자동 입장 (3라운드 순환 테스트 추천)</option>
              <option value="2x2">남 2명 · 여 2명 봇 자동 입장</option>
              <option value="3x2">남 3명 · 여 2명 봇 자동 입장 (+1 성비 & 휴식 라운드 테스트)</option>
              <option value="none">봇 없이 생성 (방 입장 후 1명씩 직접 봇 추가)</option>
            </select>
          </div>

          <div>
            <label className="block font-semibold mb-1">시작 시점</label>
            <select
              value={startMode}
              onChange={(e) => setStartMode(e.target.value as 'now' | 'wait15s' | 'wait30s')}
              className="w-full p-2.5 border border-[#d5cfc4] rounded-xl text-base sm:text-xs bg-white"
            >
              <option value="now">즉시 시작 (입장 즉시 봇 매칭 & 채팅 확인)</option>
              <option value="wait15s">15초 후 시작 (대기실 카운트다운 → 자동 매칭 확인)</option>
              <option value="wait30s">30초 후 시작 (대기실 테스트)</option>
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold mb-1">1라운드 시간(분)</label>
              <select
                value={roundMinutes}
                onChange={(e) => setRoundMinutes(Number(e.target.value))}
                className="w-full p-2.5 border border-[#d5cfc4] rounded-xl text-base sm:text-xs bg-white tabular-nums"
              >
                <option value={1}>1분 (방 안에서 즉시 다음 라운드 전환도 가능)</option>
                <option value={2}>2분</option>
                <option value={3}>3분</option>
                <option value={5}>5분</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">총 운영 시간(분)</label>
              <select
                value={durationMinutes}
                onChange={(e) => setDurationMinutes(Number(e.target.value))}
                className="w-full p-2.5 border border-[#d5cfc4] rounded-xl text-base sm:text-xs bg-white tabular-nums"
              >
                <option value={3}>3분</option>
                <option value={5}>5분</option>
                <option value={10}>10분</option>
                <option value={15}>15분</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block font-semibold mb-1">입장 허용 출생연도</label>
            <select
              value={ageScope}
              onChange={(e) => setAgeScope(e.target.value)}
              className="w-full p-2.5 border border-[#d5cfc4] rounded-xl text-base sm:text-xs bg-white"
            >
              <option value="all">전체 테스트 (1985~2005년생 모두 입장 가능)</option>
              {AGE_BANDS.map((band) => (
                <option key={band.id} value={band.id}>
                  {band.label} ({band.minBirthYear}~{band.maxBirthYear})
                </option>
              ))}
            </select>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="bg-[#f4f2ee] px-4 py-2.5 rounded-xl font-semibold text-[#1f1d1b] min-h-[44px]"
            >
              취소
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="bg-[#1f1d1b] hover:bg-[#e14b64] text-white px-5 py-2.5 rounded-xl font-bold min-h-[44px] disabled:opacity-50 transition"
            >
              {submitting ? '생성 중...' : '테스트 방 생성하기'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
