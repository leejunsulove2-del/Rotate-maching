import React, { useState, useEffect } from 'react';
import {
  CHILDREN_OPTIONS,
  REGION_OPTIONS,
  SALARY_OPTIONS,
  type Gender,
  type UserProfile,
} from '../types';
import { getDeterministicAvatarIndex, getUserAvatarUrl } from '../utils/avatars';
import { deriveGoogleNickname } from '../utils/rotation';

interface ProfileModalProps {
  isOpen: boolean;
  isFirstSetup: boolean;
  isAdmin: boolean;
  initialProfile: UserProfile | null;
  googleDisplayName: string | null;
  googleEmail: string | null;
  googlePhotoUrl: string | null;
  userUid: string;
  onSave: (data: {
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
  }) => Promise<void>;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

export function ProfileModal({
  isOpen,
  isFirstSetup,
  isAdmin,
  initialProfile,
  googleDisplayName,
  googleEmail,
  googlePhotoUrl,
  userUid,
  onSave,
  onClose,
  onNotify,
}: ProfileModalProps) {
  const [nickname, setNickname] = useState('');
  const [birthYear, setBirthYear] = useState(1994);
  const [gender, setGender] = useState<Gender>('male');
  const [bio, setBio] = useState('');
  const [height, setHeight] = useState(174);
  const [job, setJob] = useState('');
  const [region, setRegion] = useState<string>(REGION_OPTIONS[0]);
  const [salary, setSalary] = useState<string>(SALARY_OPTIONS[2]);
  const [childrenPreference, setChildrenPreference] = useState<string>(CHILDREN_OPTIONS[0]);
  const [useGooglePhoto, setUseGooglePhoto] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const googleDerivedNickname = deriveGoogleNickname(googleDisplayName, googleEmail, userUid);
  const isNicknameLocked = !isAdmin;
  const isBirthYearLocked = !isAdmin && !isFirstSetup;

  useEffect(() => {
    if (isOpen) {
      if (isAdmin) {
        setNickname(initialProfile?.nickname || googleDerivedNickname);
      } else {
        setNickname(initialProfile?.nickname || googleDerivedNickname);
      }
      setBirthYear(initialProfile?.birthYear || 1994);
      setGender(initialProfile?.gender || 'male');
      setBio(initialProfile?.bio || '');
      setHeight(initialProfile?.height || (initialProfile?.gender === 'female' ? 163 : 175));
      setJob(initialProfile?.job || '');
      setRegion(initialProfile?.region || REGION_OPTIONS[0]);
      setSalary(initialProfile?.salary || SALARY_OPTIONS[2]);
      setChildrenPreference(initialProfile?.childrenPreference || CHILDREN_OPTIONS[0]);
      if (initialProfile) {
        setUseGooglePhoto(Boolean(initialProfile.photoUrl));
      } else {
        setUseGooglePhoto(Boolean(googlePhotoUrl));
      }
    }
  }, [isOpen, initialProfile, googlePhotoUrl, isAdmin, googleDerivedNickname]);

  if (!isOpen) return null;

  const fallbackAvatarIdx = initialProfile?.avatarIndex ?? getDeterministicAvatarIndex(userUid || 'default');
  const fallbackIllustration = getUserAvatarUrl(gender, fallbackAvatarIdx);
  const hasValidGooglePhoto = Boolean(googlePhotoUrl && googlePhotoUrl.startsWith('https://'));
  const previewUrl =
    useGooglePhoto && hasValidGooglePhoto ? googlePhotoUrl! : fallbackIllustration;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const effectiveNick = isNicknameLocked
      ? (initialProfile?.nickname || googleDerivedNickname)
      : nickname.trim();
    const effectiveBirthYear = isBirthYearLocked
      ? (initialProfile?.birthYear || Number(birthYear))
      : Number(birthYear);
    const trimmedJob = job.trim();
    const trimmedBio = bio.trim();

    if (effectiveNick.length < 2 || effectiveNick.length > 24) {
      onNotify('닉네임(이름)은 2자 이상 24자 이하로 입력해 주세요.');
      return;
    }
    if (effectiveBirthYear < 1980 || effectiveBirthYear > 2005 || !Number.isInteger(effectiveBirthYear)) {
      onNotify('출생연도는 1980~2005 사이의 4자리 숫자로 입력해 주세요.');
      return;
    }
    if (height < 130 || height > 220) {
      onNotify('키는 130cm ~ 220cm 사이로 입력해 주세요.');
      return;
    }
    if (trimmedJob.length < 1 || trimmedJob.length > 30) {
      onNotify('직업을 1~30자 이내로 입력해 주세요.');
      return;
    }
    if (trimmedBio.length > 100) {
      onNotify('인삿말은 100자 이내로 작성해 주세요.');
      return;
    }

    const chosenPhotoUrl =
      useGooglePhoto && hasValidGooglePhoto ? googlePhotoUrl!.slice(0, 500) : '';

    setSubmitting(true);
    try {
      await onSave({
        nickname: effectiveNick,
        birthYear: effectiveBirthYear,
        gender,
        bio: trimmedBio,
        height: Number(height),
        job: trimmedJob,
        region,
        salary,
        childrenPreference,
        photoUrl: chosenPhotoUrl,
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/45 flex items-end sm:items-center justify-center p-0 sm:p-4 z-50">
      <div className="bg-white rounded-t-3xl sm:rounded-2xl p-5 sm:p-6 pb-8 sm:pb-6 w-full max-w-md border border-[#e6e0d6] max-h-[92dvh] overflow-y-auto">
        <div className="w-10 h-1 bg-[#d5cfc4] rounded-full mx-auto mb-3 sm:hidden" />
        <h3 className="text-lg font-bold text-[#1f1d1b]">
          {isFirstSetup ? '소개팅 프로필 등록' : '내 프로필 수정'}
        </h3>
        <p className="text-xs text-[#6b665f] mt-1 mb-4 leading-relaxed">
          {isAdmin
            ? '관리자 모드에서는 테스트를 위해 닉네임과 출생연도를 자유롭게 변경할 수 있습니다.'
            : 'Google 계정 이름이 고유 닉네임으로 적용되며, 이름과 등록된 출생연도는 변경할 수 없습니다.'}
        </p>

        <form onSubmit={handleSubmit} className="space-y-3.5 text-xs">
          {/* Profile image source preview (Google photo vs fixed gender illustration) */}
          <div className="bg-[#f8f6f3] border border-[#e6e0d6] rounded-xl p-3 flex items-center gap-3.5">
            <img
              src={previewUrl}
              alt="프로필 이미지 미리보기"
              referrerPolicy="no-referrer"
              className="w-14 h-14 rounded-full object-cover object-top border border-[#d5cfc4] bg-white shrink-0"
            />
            <div className="flex-1 min-w-0 space-y-1.5">
              <p className="font-semibold text-[#1f1d1b]">표시될 프로필 이미지</p>
              {hasValidGooglePhoto ? (
                <label className="flex items-center gap-2 cursor-pointer select-none text-[11px] text-[#1f1d1b] min-h-[32px]">
                  <input
                    type="checkbox"
                    checked={useGooglePhoto}
                    onChange={(e) => setUseGooglePhoto(e.target.checked)}
                    className="accent-[#e14b64] w-4 h-4 shrink-0"
                  />
                  <span>Google 계정 프로필 사진 사용 (미체크 시 성별 일러스트)</span>
                </label>
              ) : (
                <p className="text-[11px] text-[#6b665f]">
                  성별에 맞는 고유 일러스트가 자동 배정됩니다.
                </p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold mb-1 text-[#1f1d1b]">
                닉네임 (Google 실명)
              </label>
              <input
                type="text"
                value={nickname}
                onChange={(e) => !isNicknameLocked && setNickname(e.target.value)}
                maxLength={24}
                disabled={isNicknameLocked}
                placeholder="Google 이름 자동 연동"
                className="w-full p-2.5 border border-[#d5cfc4] rounded-xl text-base sm:text-xs bg-white focus:outline-none focus:border-[#e14b64] disabled:bg-[#f4f2ee] disabled:text-[#6b665f] disabled:cursor-not-allowed"
                required
              />
              <p className="text-[10px] text-[#6b665f] mt-1">
                {isNicknameLocked ? 'Google 계정 고유 이름 (수정 불가)' : '관리자 테스트: 임의 변경 가능'}
              </p>
            </div>

            <div>
              <label className="block font-semibold mb-1 text-[#1f1d1b]">출생연도 (4자리)</label>
              <input
                type="number"
                value={birthYear}
                onChange={(e) => !isBirthYearLocked && setBirthYear(Number(e.target.value))}
                min={1980}
                max={2005}
                disabled={isBirthYearLocked}
                className="w-full p-2.5 border border-[#d5cfc4] rounded-xl text-base sm:text-xs bg-white tabular-nums focus:outline-none focus:border-[#e14b64] disabled:bg-[#f4f2ee] disabled:text-[#6b665f] disabled:cursor-not-allowed"
                required
              />
              <p className="text-[10px] text-[#6b665f] mt-1">
                {isBirthYearLocked
                  ? '고유 출생연도 (수정 불가)'
                  : isAdmin
                  ? '관리자 테스트: 임의 변경 가능'
                  : '최초 등록 후 변경할 수 없습니다'}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold mb-1 text-[#1f1d1b]">성별</label>
              <select
                value={gender}
                onChange={(e) => setGender(e.target.value as Gender)}
                className="w-full p-2.5 border border-[#d5cfc4] rounded-xl text-base sm:text-xs bg-white focus:outline-none focus:border-[#e14b64]"
              >
                <option value="male">남성</option>
                <option value="female">여성</option>
              </select>
            </div>

            <div>
              <label className="block font-semibold mb-1 text-[#1f1d1b]">키 (cm)</label>
              <input
                type="number"
                value={height}
                onChange={(e) => setHeight(Number(e.target.value))}
                min={130}
                max={220}
                className="w-full p-2.5 border border-[#d5cfc4] rounded-xl text-base sm:text-xs bg-white tabular-nums focus:outline-none focus:border-[#e14b64]"
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold mb-1 text-[#1f1d1b]">직업</label>
              <input
                type="text"
                value={job}
                onChange={(e) => setJob(e.target.value)}
                maxLength={30}
                placeholder="예: 프로덕트 디자이너"
                className="w-full p-2.5 border border-[#d5cfc4] rounded-xl text-base sm:text-xs bg-white focus:outline-none focus:border-[#e14b64]"
                required
              />
            </div>

            <div>
              <label className="block font-semibold mb-1 text-[#1f1d1b]">거주 지역</label>
              <select
                value={region}
                onChange={(e) => setRegion(e.target.value)}
                className="w-full p-2.5 border border-[#d5cfc4] rounded-xl text-base sm:text-xs bg-white focus:outline-none focus:border-[#e14b64]"
              >
                {REGION_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold mb-1 text-[#1f1d1b]">연봉 구간</label>
              <select
                value={salary}
                onChange={(e) => setSalary(e.target.value)}
                className="w-full p-2.5 border border-[#d5cfc4] rounded-xl text-base sm:text-xs bg-white focus:outline-none focus:border-[#e14b64]"
              >
                {SALARY_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block font-semibold mb-1 text-[#1f1d1b]">자녀 희망</label>
              <select
                value={childrenPreference}
                onChange={(e) => setChildrenPreference(e.target.value)}
                className="w-full p-2.5 border border-[#d5cfc4] rounded-xl text-base sm:text-xs bg-white focus:outline-none focus:border-[#e14b64]"
              >
                {CHILDREN_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block font-semibold mb-1 text-[#1f1d1b]">인삿말 (최대 100자)</label>
            <textarea
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              maxLength={100}
              rows={2}
              placeholder="예: 주말에는 전시회 보러 다니고 조용한 카페에서 대화 나누는 걸 좋아합니다."
              className="w-full p-2.5 border border-[#d5cfc4] rounded-xl text-base sm:text-xs resize-none bg-white focus:outline-none focus:border-[#e14b64]"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            {!isFirstSetup && (
              <button
                type="button"
                onClick={onClose}
                disabled={submitting}
                className="bg-[#f4f2ee] px-4 py-2.5 rounded-xl font-semibold text-[#1f1d1b] min-h-[44px]"
              >
                취소
              </button>
            )}
            <button
              type="submit"
              disabled={submitting}
              className="bg-[#1f1d1b] hover:bg-[#e14b64] text-white px-5 py-2.5 rounded-xl font-bold transition min-h-[44px] disabled:opacity-50"
            >
              {submitting ? '저장 중...' : '저장하고 시작하기'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
