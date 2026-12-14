import type { Gender, RoomParticipant, UserProfile } from '../types';
import { getDeterministicAvatarIndex } from './avatars';

export type BotPreset = '3x3' | '2x2' | '3x2' | 'none';

export interface SimulatedMessage {
  id: string;
  senderId: string;
  senderName: string;
  text: string;
  createdAtMs: number;
}

interface BotTemplate {
  uid: string;
  nickname: string;
  gender: Gender;
  height: number;
  job: string;
  region: string;
  salary: string;
  childrenPreference: string;
  bio: string;
  participatedCount: number;
  matchedCount: number;
  yearOffsetRatio: number;
}

const MALE_BOT_TEMPLATES: BotTemplate[] = [
  {
    uid: 'bot-m-1',
    nickname: '민준(봇)',
    gender: 'male',
    height: 178,
    job: '백엔드 개발자',
    region: '서울',
    salary: '7,000만 ~ 1억원',
    childrenPreference: '서로 상의 후 결정',
    bio: '주말엔 조용한 카페에서 책 읽거나 한강 러닝 즐깁니다.',
    participatedCount: 4,
    matchedCount: 2,
    yearOffsetRatio: 0.25,
  },
  {
    uid: 'bot-m-2',
    nickname: '서준(봇)',
    gender: 'male',
    height: 181,
    job: '건축 설계사',
    region: '경기',
    salary: '5,000만 ~ 7,000만원',
    childrenPreference: '자녀 희망',
    bio: '진중한 대화와 소소한 맛집 탐방을 좋아합니다.',
    participatedCount: 3,
    matchedCount: 1,
    yearOffsetRatio: 0.5,
  },
  {
    uid: 'bot-m-3',
    nickname: '도윤(봇)',
    gender: 'male',
    height: 175,
    job: '프로덕트 매니저',
    region: '서울',
    salary: '7,000만 ~ 1억원',
    childrenPreference: '자녀 희망',
    bio: '긍정적이고 유머 감각이 잘 통하는 분을 만나고 싶어요.',
    participatedCount: 6,
    matchedCount: 3,
    yearOffsetRatio: 0.75,
  },
  {
    uid: 'bot-m-4',
    nickname: '지후(봇)',
    gender: 'male',
    height: 179,
    job: '데이터 분석가',
    region: '인천',
    salary: '5,000만 ~ 7,000만원',
    childrenPreference: '서로 상의 후 결정',
    bio: '차분하게 이야기를 잘 들어주는 편입니다.',
    participatedCount: 2,
    matchedCount: 1,
    yearOffsetRatio: 0.4,
  },
  {
    uid: 'bot-m-5',
    nickname: '현우(봇)',
    gender: 'male',
    height: 176,
    job: '마케팅 팀장',
    region: '서울',
    salary: '7,000만 ~ 1억원',
    childrenPreference: '딩크(자녀 비희망)',
    bio: '전시회 관람과 드라이브를 좋아합니다.',
    participatedCount: 5,
    matchedCount: 2,
    yearOffsetRatio: 0.15,
  },
  {
    uid: 'bot-m-6',
    nickname: '태오(봇)',
    gender: 'male',
    height: 183,
    job: '금융권 애널리스트',
    region: '서울',
    salary: '1억원 이상',
    childrenPreference: '자녀 희망',
    bio: '서로 배려하며 오래 함께할 좋은 인연 찾고 있습니다.',
    participatedCount: 7,
    matchedCount: 4,
    yearOffsetRatio: 0.65,
  },
];

const FEMALE_BOT_TEMPLATES: BotTemplate[] = [
  {
    uid: 'bot-f-1',
    nickname: '서연(봇)',
    gender: 'female',
    height: 164,
    job: 'UX 디자이너',
    region: '서울',
    salary: '5,000만 ~ 7,000만원',
    childrenPreference: '서로 상의 후 결정',
    bio: '따뜻한 분위기의 카페와 산책을 좋아합니다.',
    participatedCount: 3,
    matchedCount: 2,
    yearOffsetRatio: 0.35,
  },
  {
    uid: 'bot-f-2',
    nickname: '지우(봇)',
    gender: 'female',
    height: 167,
    job: '초등 교사',
    region: '경기',
    salary: '5,000만 ~ 7,000만원',
    childrenPreference: '자녀 희망',
    bio: '대화가 편안하고 다정한 분과 인연이 닿길 바라요.',
    participatedCount: 5,
    matchedCount: 3,
    yearOffsetRatio: 0.55,
  },
  {
    uid: 'bot-f-3',
    nickname: '하윤(봇)',
    gender: 'female',
    height: 162,
    job: '브랜드 마케터',
    region: '서울',
    salary: '5,000만 ~ 7,000만원',
    childrenPreference: '서로 상의 후 결정',
    bio: '필라테스와 베이킹이 취미예요. 잘 부탁드립니다!',
    participatedCount: 2,
    matchedCount: 1,
    yearOffsetRatio: 0.8,
  },
  {
    uid: 'bot-f-4',
    nickname: '수빈(봇)',
    gender: 'female',
    height: 165,
    job: '약사',
    region: '서울',
    salary: '7,000만 ~ 1억원',
    childrenPreference: '자녀 희망',
    bio: '일과 삶의 균형을 소중히 여기며 성실하게 지내고 있어요.',
    participatedCount: 4,
    matchedCount: 2,
    yearOffsetRatio: 0.2,
  },
  {
    uid: 'bot-f-5',
    nickname: '채원(봇)',
    gender: 'female',
    height: 168,
    job: '해외영업 담당자',
    region: '인천',
    salary: '5,000만 ~ 7,000만원',
    childrenPreference: '딩크(자녀 비희망)',
    bio: '여행과 음악 이야기를 나눌 수 있는 분이면 좋겠어요.',
    participatedCount: 6,
    matchedCount: 3,
    yearOffsetRatio: 0.6,
  },
  {
    uid: 'bot-f-6',
    nickname: '예은(봇)',
    gender: 'female',
    height: 161,
    job: '콘텐츠 에디터',
    region: '서울',
    salary: '3,000만 ~ 5,000만원',
    childrenPreference: '서로 상의 후 결정',
    bio: '소소한 일상 이야기로 자주 웃을 수 있는 분을 찾아요.',
    participatedCount: 1,
    matchedCount: 1,
    yearOffsetRatio: 0.9,
  },
];

function computeBirthYearInRange(minYear: number, maxYear: number, ratio: number): number {
  const span = Math.max(0, maxYear - minYear);
  return Math.min(maxYear, Math.max(minYear, Math.round(minYear + span * ratio)));
}

function toBotEntities(
  tpl: BotTemplate,
  minBirthYear: number,
  maxBirthYear: number,
  joinedAt: number
): { profile: UserProfile; participant: RoomParticipant } {
  const birthYear = computeBirthYearInRange(minBirthYear, maxBirthYear, tpl.yearOffsetRatio);
  const avatarIndex = getDeterministicAvatarIndex(tpl.uid);

  const profile: UserProfile = {
    uid: tpl.uid,
    nickname: tpl.nickname,
    birthYear,
    gender: tpl.gender,
    bio: tpl.bio,
    height: tpl.height,
    job: tpl.job,
    region: tpl.region,
    salary: tpl.salary,
    childrenPreference: tpl.childrenPreference,
    avatarIndex: 0,
    photoUrl: '',
    participatedCount: tpl.participatedCount,
    matchedCount: tpl.matchedCount,
    dailyJoinDate: '',
    dailyJoinCount: 0,
    blockedUntil: 0,
    blockReason: '',
  };

  const participant: RoomParticipant = {
    uid: tpl.uid,
    nickname: tpl.nickname,
    birthYear,
    gender: tpl.gender,
    avatarIndex: 0,
    photoUrl: '',
    joinedAt,
  };

  return { profile, participant };
}

export function isBotUid(uid: string): boolean {
  return uid.startsWith('bot-');
}

export function createNextSingleBot(
  gender: Gender,
  minBirthYear: number,
  maxBirthYear: number,
  existingUids: Set<string>,
  joinedAt: number = Date.now()
): { profile: UserProfile; participant: RoomParticipant } | null {
  const pool = gender === 'male' ? MALE_BOT_TEMPLATES : FEMALE_BOT_TEMPLATES;
  const tpl = pool.find((item) => !existingUids.has(item.uid));
  if (!tpl) return null;
  return toBotEntities(tpl, minBirthYear, maxBirthYear, joinedAt);
}

export function createBotPresetRoster(
  preset: BotPreset,
  minBirthYear: number,
  maxBirthYear: number,
  baseJoinedAt: number = Date.now()
): { profiles: Record<string, UserProfile>; participants: RoomParticipant[] } {
  const counts: Record<BotPreset, { m: number; f: number }> = {
    '3x3': { m: 3, f: 3 },
    '2x2': { m: 2, f: 2 },
    '3x2': { m: 3, f: 2 },
    none: { m: 0, f: 0 },
  };
  const target = counts[preset];
  const profiles: Record<string, UserProfile> = {};
  const participants: RoomParticipant[] = [];

  for (let i = 0; i < target.m; i++) {
    const tpl = MALE_BOT_TEMPLATES[i];
    if (tpl) {
      const entity = toBotEntities(tpl, minBirthYear, maxBirthYear, baseJoinedAt + i * 10);
      profiles[entity.profile.uid] = entity.profile;
      participants.push(entity.participant);
    }
  }
  for (let i = 0; i < target.f; i++) {
    const tpl = FEMALE_BOT_TEMPLATES[i];
    if (tpl) {
      const entity = toBotEntities(tpl, minBirthYear, maxBirthYear, baseJoinedAt + 100 + i * 10);
      profiles[entity.profile.uid] = entity.profile;
      participants.push(entity.participant);
    }
  }

  return { profiles, participants };
}

interface DialogueTurn {
  speaker: 'male' | 'female';
  text: string;
}

const DIALOGUE_SCRIPTS: DialogueTurn[][] = [
  [
    { speaker: 'male', text: '안녕하세요! Round {R}에서 만나 뵙게 되어 반갑습니다 😊' },
    { speaker: 'female', text: '안녕하세요~ 반가워요! 프로필 보니까 취미가 되게 멋지시던데요?' },
    { speaker: 'male', text: '감사합니다 ㅎㅎ 평소 주말에는 주로 어떤 거 하면서 보내세요?' },
    { speaker: 'female', text: '요즘은 예쁜 카페 찾아다니거나 가볍게 운동하면서 쉬는 편이에요!' },
    { speaker: 'male', text: '좋네요! 저도 조용한 카페 좋아해서 이야기가 잘 통할 것 같아요.' },
  ],
  [
    { speaker: 'female', text: '반갑습니다! 첫인상이 되게 선해 보이셔서 편안하네요 :)' },
    { speaker: 'male', text: '그렇게 말씀해 주시니 감사합니다! 오늘 로테이션은 어떠세요?' },
    { speaker: 'female', text: '짧지만 집중해서 1:1로 대화하니까 상대분 매력을 빨리 알게 되는 것 같아요.' },
    { speaker: 'male', text: '맞아요. 혹시 선호하시는 데이트 스타일이 있으신가요?' },
    { speaker: 'female', text: '저는 맛집에서 식사하고 천천히 산책하면서 이야기하는 걸 좋아해요!' },
  ],
  [
    { speaker: 'male', text: '안녕하세요! Round {R} 파트너가 되었네요. 반갑습니다!' },
    { speaker: 'female', text: '안녕하세요! 아까 대기실에서 닉네임 보고 궁금했어요 ㅎㅎ' },
    { speaker: 'male', text: '오 정말요? 거주 지역이 가까우시면 나중에 커피 한잔해도 좋겠네요.' },
    { speaker: 'female', text: '네! 대화가 즐거워서 시간이 금방 가네요. 일은 요즘 많이 바쁘신가요?' },
    { speaker: 'male', text: '그래도 주말엔 꼭 시간 내서 쉬려고 해요. 오늘 좋은 인연 되면 좋겠습니다!' },
  ],
  [
    { speaker: 'female', text: '안녕하세요~ 이번 라운드 잘 부탁드려요!' },
    { speaker: 'male', text: '반갑습니다! 프로필에 적어두신 인삿말이 인상 깊었어요.' },
    { speaker: 'female', text: '감사해요 :) 서로 배려하면서 편하게 대화하는 분이 이상형이거든요.' },
    { speaker: 'male', text: '저도 가치관이 비슷한 분을 찾고 있었는데 정말 공감됩니다.' },
    { speaker: 'female', text: '끝나고 호감 선택 시간에도 꼭 기억하겠습니다 😊' },
  ],
];

export function getDialogueTurn(
  roundNumber: number,
  stepIndex: number,
  pairId: string
): DialogueTurn | null {
  let hash = roundNumber * 31;
  for (let i = 0; i < pairId.length; i++) {
    hash = (hash * 33 + pairId.charCodeAt(i)) >>> 0;
  }
  const script = DIALOGUE_SCRIPTS[hash % DIALOGUE_SCRIPTS.length];
  if (stepIndex < 0 || stepIndex >= script.length) return null;
  const turn = script[stepIndex];
  return {
    speaker: turn.speaker,
    text: turn.text.replace('{R}', String(roundNumber)),
  };
}

export function getBotReplyToHuman(
  humanText: string,
  botProfile: UserProfile | undefined,
  roundNumber: number
): string {
  const clean = humanText.trim();
  const job = botProfile?.job || '직장인';
  const region = botProfile?.region || '서울';

  if (/안녕|반갑|하이|hello/i.test(clean)) {
    return `안녕하세요! Round ${roundNumber}에서 뵙게 되어 정말 반가워요 😊`;
  }
  if (/어디|지역|살아|사세/i.test(clean)) {
    return `저는 ${region} 쪽에 거주하고 있어요! 혹시 가까우신가요?`;
  }
  if (/직업|무슨 일|일하|회사/i.test(clean)) {
    return `저는 현재 ${job}로 일하고 있습니다. 어떤 분야에 종사하세요?`;
  }
  if (/취미|주말|좋아/i.test(clean)) {
    return `${botProfile?.bio || '주말에는 맛집 탐방이나 산책을 즐기는 편이에요!'} 혹시 즐겨 하시는 취미 있으신가요?`;
  }
  const genericReplies = [
    `오, 정말 공감되네요! Round ${roundNumber} 시간이 짧아서 아쉽지만 대화가 즐거워요 ㅎㅎ`,
    `말씀을 참 따뜻하게 하시네요 :) 평소 이상형은 어떤 분이신가요?`,
    `그렇군요! 저랑 잘 맞는 부분이 많은 것 같아 기분 좋네요 😊`,
  ];
  return genericReplies[clean.length % genericReplies.length];
}
