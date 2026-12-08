import type { Category, Locale, SizeTier } from '@gamelet/shared';

export interface UiDictionary {
  siteName: string;
  tagline: string;
  nav: {
    weekly: string;
    archive: string;
    jam: string;
    aiPublish: string;
  };
  hero: {
    issueBadge: (n: number) => string;
    featuredLabel: string;
    playNow: string;
    offlineReady: string;
    zeroLogin: string;
  };
  filters: {
    allSizes: string;
    allCategories: string;
    emptyState: string;
  };
  categories: Record<Category, string>;
  sizeTiers: Record<SizeTier, string>;
  play: {
    restart: string;
    mute: string;
    unmute: string;
    fullscreen: string;
    exitFullscreen: string;
    qrPlay: string;
    qrTitle: string;
    qrDesc: string;
    share: string;
    copied: string;
    offlineBadge: string;
    onlineBadge: string;
    landscapeHint: string;
    whatIsIt: string;
    howToPlay: string;
    dossierTitle: string;
    author: string;
    version: string;
    sizeLabel: string;
    categoryLabel: string;
    controlsLabel: string;
    builtWithLabel: string;
    receiptLabel: string;
    viewLedger: string;
    backWeekly: string;
  };
  archive: {
    title: string;
    subtitle: string;
    issueHeading: (n: number) => string;
  };
  jam: {
    title: string;
    subtitle: string;
  };
  publishModal: {
    title: string;
    subtitle: string;
    mcpLabel: string;
    cliLabel: string;
    copy: string;
    copied: string;
    close: string;
    note: string;
  };
  footer: {
    colophon: string;
  };
}

export const TRANSLATIONS: Record<Locale, UiDictionary> = {
  en: {
    siteName: 'Gamelet',
    tagline: 'Weekly curated offline-first HTML5 micro-games. Zero login. Mobile-first.',
    nav: {
      weekly: 'Weekly',
      archive: 'Archive',
      jam: '1MB Jam',
      aiPublish: 'AI Publish',
    },
    hero: {
      issueBadge: (n) => `ISSUE #${String(n).padStart(3, '0')}`,
      featuredLabel: 'Featured Pick',
      playNow: 'Play Now',
      offlineReady: 'Offline Ready',
      zeroLogin: 'No Login',
    },
    filters: {
      allSizes: 'All Sizes',
      allCategories: 'All Genres',
      emptyState: 'No games match the current filter.',
    },
    categories: {
      puzzle: 'Puzzle',
      arcade: 'Arcade',
      physics: 'Physics',
      roguelite: 'Roguelite',
      card: 'Card & Strategy',
      strategy: 'Tactics & TD',
      idle: 'Idle & Sim',
      rhythm: 'Rhythm',
    },
    sizeTiers: {
      micro: 'MICRO <100KB',
      tiny: 'TINY <1MB',
      mini: 'MINI <5MB',
      standard: 'STD ≤10MB',
    },
    play: {
      restart: 'Restart',
      mute: 'Mute',
      unmute: 'Unmute',
      fullscreen: 'Fullscreen',
      exitFullscreen: 'Exit',
      qrPlay: 'Phone QR',
      qrTitle: 'Scan to Play on Mobile',
      qrDesc: 'Open directly in your mobile browser. Cached automatically for offline play.',
      share: 'Share',
      copied: 'Link copied',
      offlineBadge: 'Offline Cached',
      onlineBadge: 'Sandboxed',
      landscapeHint: 'This game is designed for landscape mode — rotate your phone for the best view.',
      whatIsIt: 'What Is It',
      howToPlay: 'How To Play',
      dossierTitle: 'Edition Dossier',
      author: 'Developer',
      version: 'Version',
      sizeLabel: 'Bundle Size',
      categoryLabel: 'Genre',
      controlsLabel: 'Controls',
      builtWithLabel: 'Built With',
      receiptLabel: 'Ed25519 Receipt',
      viewLedger: 'Verify in Public Ledger',
      backWeekly: 'Back to Weekly',
    },
    archive: {
      title: 'Weekly Archive',
      subtitle: 'Every published Gamelet issue, permanently archived in Git.',
      issueHeading: (n) => `Issue #${String(n).padStart(3, '0')}`,
    },
    jam: {
      title: '1MB Jam Showcase',
      subtitle: 'Pure craft under 1,048,576 bytes — zero external CDNs, instant load.',
    },
    publishModal: {
      title: 'Publish with Your AI Coding Tool',
      subtitle: 'Gamelet standardizes 4-language metadata, 1280×800 WebP cover, and Ed25519 receipts in one step.',
      mcpLabel: 'Claude Code / Cursor / Antigravity (MCP)',
      cliLabel: 'Codex / DeepSeek / Terminal Agent (CLI + SKILL.md)',
      copy: 'Copy',
      copied: 'Copied',
      close: 'Close',
      note: 'Hard limits: ≤10MB ZIP, 100% offline self-contained, touch-ready, 4 languages.',
    },
    footer: {
      colophon: 'Gamelet · oncebench.com · Curated HTML5 Micro-Game Weekly · Offline-First & Zero-Login',
    },
  },
  zh: {
    siteName: 'Gamelet',
    tagline: '纯网页、手机优先、离线可玩、免登录的 AI 创意微游戏周刊。',
    nav: {
      weekly: '本周精选',
      archive: '往期归档',
      jam: '1MB 挑战',
      aiPublish: 'AI 发布',
    },
    hero: {
      issueBadge: (n) => `第 ${String(n).padStart(3, '0')} 期`,
      featuredLabel: '本周头号精选',
      playNow: '立即试玩',
      offlineReady: '断网可玩',
      zeroLogin: '免登录',
    },
    filters: {
      allSizes: '全部体积',
      allCategories: '全部玩法',
      emptyState: '当前筛选条件下暂无作品。',
    },
    categories: {
      puzzle: '解谜 / 逻辑',
      arcade: '街机 / 反应',
      physics: '物理 / 沙盒',
      roguelite: '微型肉鸽',
      card: '卡牌 / 棋牌',
      strategy: '策略 / 塔防',
      idle: '放置 / 增量',
      rhythm: '节奏 / 音乐',
    },
    sizeTiers: {
      micro: 'MICRO <100KB',
      tiny: 'TINY <1MB',
      mini: 'MINI <5MB',
      standard: 'STD ≤10MB',
    },
    play: {
      restart: '重开',
      mute: '静音',
      unmute: '取消静音',
      fullscreen: '全屏',
      exitFullscreen: '退出',
      qrPlay: '扫码手机玩',
      qrTitle: '手机扫码即玩',
      qrDesc: '手机浏览器打开即玩，首次加载后自动缓存，断网也可继续游玩。',
      share: '分享',
      copied: '已复制链接',
      offlineBadge: '已离线缓存',
      onlineBadge: '独立沙箱运行',
      landscapeHint: '本游戏为横屏设计，建议横置手机以获得最佳视野。',
      whatIsIt: '这是什么',
      howToPlay: '怎么玩',
      dossierTitle: '作品档案与存证',
      author: '作者',
      version: '当前版本',
      sizeLabel: '包体体积',
      categoryLabel: '玩法分类',
      controlsLabel: '支持操作',
      builtWithLabel: 'AI 创作工具',
      receiptLabel: '签名存证编号',
      viewLedger: '公开账本核验',
      backWeekly: '返回本周精选',
    },
    archive: {
      title: '周刊往期归档',
      subtitle: '每一期精选游戏均在 GitHub 公开归档并附带脱敏数字签名存证。',
      issueHeading: (n) => `第 ${String(n).padStart(3, '0')} 期周刊`,
    },
    jam: {
      title: '1MB 极限创意展',
      subtitle: '小于 1 MB 的纯代码与矢量艺术结晶，零外链秒开。',
    },
    publishModal: {
      title: '用你的 AI 编程工具一键发布',
      subtitle: '自动生成 4 语元数据、1280×800 WebP 封面、5 步离线扫描与 Ed25519 收益凭证。',
      mcpLabel: 'Claude Code / Cursor / Antigravity (MCP)',
      cliLabel: 'Codex / DeepSeek / 终端 Agent (CLI + SKILL.md)',
      copy: '复制',
      copied: '已复制',
      close: '关闭',
      note: '红线约束：ZIP ≤10MB、100% 离线零外链、支持手机触控、包含英/中/日/韩 4 语言说明。',
    },
    footer: {
      colophon: 'Gamelet · oncebench.com · AI 创意网页小游戏周刊 · 离线优先 · 免登录',
    },
  },
  ja: {
    siteName: 'Gamelet',
    tagline: 'ログイン不要・オフライン対応・モバイル優先のクリエイティブWebゲーム週刊誌。',
    nav: {
      weekly: '今週号',
      archive: 'アーカイブ',
      jam: '1MB Jam',
      aiPublish: 'AI 公開',
    },
    hero: {
      issueBadge: (n) => `ISSUE #${String(n).padStart(3, '0')}`,
      featuredLabel: '今週のイチオシ',
      playNow: '今すぐプレイ',
      offlineReady: 'オフライン対応',
      zeroLogin: '登録不要',
    },
    filters: {
      allSizes: '全サイズ',
      allCategories: '全ジャンル',
      emptyState: '条件に一致するゲームがありません。',
    },
    categories: {
      puzzle: 'パズル / 論理',
      arcade: 'アーケード',
      physics: '物理 / サンドボックス',
      roguelite: 'ミニローグライト',
      card: 'カード / ボード',
      strategy: '戦略 / タワー防衛',
      idle: '放置 / 育成',
      rhythm: 'リズム / 音楽',
    },
    sizeTiers: {
      micro: 'MICRO <100KB',
      tiny: 'TINY <1MB',
      mini: 'MINI <5MB',
      standard: 'STD ≤10MB',
    },
    play: {
      restart: 'リスタート',
      mute: 'ミュート',
      unmute: '音あり',
      fullscreen: '全画面',
      exitFullscreen: '終了',
      qrPlay: 'スマホQR',
      qrTitle: 'スマホで読み取ってプレイ',
      qrDesc: 'ブラウザで即プレイ可能。自動でキャッシュされオフラインでも遊べます。',
      share: '共有',
      copied: 'URLをコピー',
      offlineBadge: 'オフライン保存済',
      onlineBadge: 'サンドボックス',
      landscapeHint: '横向き推奨のゲームです。端末を横にしてお楽しみください。',
      whatIsIt: 'ゲーム概要',
      howToPlay: '遊び方',
      dossierTitle: '作品データ',
      author: '作者',
      version: 'バージョン',
      sizeLabel: '容量',
      categoryLabel: 'ジャンル',
      controlsLabel: '操作方法',
      builtWithLabel: '制作ツール',
      receiptLabel: '署名レシート',
      viewLedger: '公開台帳で確認',
      backWeekly: '今週号に戻る',
    },
    archive: {
      title: '週刊アーカイブ',
      subtitle: 'すべての公開作品と改ざん不能な公開台帳ログを保存。',
      issueHeading: (n) => `第 ${String(n).padStart(3, '0')} 号`,
    },
    jam: {
      title: '1MB Jam 特集',
      subtitle: '1MB未満で創られた純粋なWebゲームの結晶。',
    },
    publishModal: {
      title: 'AIツールでワンクリック公開',
      subtitle: '4言語メタデータ生成、1280×800 WebPカバー、オフライン検証を一括実行。',
      mcpLabel: 'Claude Code / Cursor / Antigravity (MCP)',
      cliLabel: 'Codex / DeepSeek / ターミナルAgent (CLI + SKILL.md)',
      copy: 'コピー',
      copied: 'コピー済',
      close: '閉じる',
      note: '必須条件: ZIP 10MB以下・完全オフライン・タッチ対応・4言語対応。',
    },
    footer: {
      colophon: 'Gamelet · oncebench.com · クリエイティブWebミニゲーム週刊誌',
    },
  },
  ko: {
    siteName: 'Gamelet',
    tagline: '로그인 없이 바로 즐기는 오프라인 지원·모바일 우선 인디 웹게임 주간지.',
    nav: {
      weekly: '이번 호',
      archive: '아카이브',
      jam: '1MB 잼',
      aiPublish: 'AI 배포',
    },
    hero: {
      issueBadge: (n) => `ISSUE #${String(n).padStart(3, '0')}`,
      featuredLabel: '이번 주 추천작',
      playNow: '바로 플레이',
      offlineReady: '오프라인 지원',
      zeroLogin: '로그인 없음',
    },
    filters: {
      allSizes: '모든 용량',
      allCategories: '모든 장르',
      emptyState: '조건에 맞는 게임이 없습니다.',
    },
    categories: {
      puzzle: '퍼즐 / 논리',
      arcade: '아케이드 / 반응',
      physics: '물리 / 샌드박스',
      roguelite: '미니 로그라이트',
      card: '카드 / 보드',
      strategy: '전략 / 타워 디펜스',
      idle: '방치 / 시뮬레이션',
      rhythm: '리듬 / 음악',
    },
    sizeTiers: {
      micro: 'MICRO <100KB',
      tiny: 'TINY <1MB',
      mini: 'MINI <5MB',
      standard: 'STD ≤10MB',
    },
    play: {
      restart: '다시 시작',
      mute: '음소거',
      unmute: '소리 켜기',
      fullscreen: '전체 화면',
      exitFullscreen: '나가기',
      qrPlay: '모바일 QR',
      qrTitle: '스마트폰으로 스캔해서 플레이',
      qrDesc: '모바일 브라우저에서 바로 실행되며 자동으로 오프라인 캐시됩니다.',
      share: '공유',
      copied: '링크 복사됨',
      offlineBadge: '오프라인 저장됨',
      onlineBadge: '격리 샌드박스',
      landscapeHint: '가로 화면에 최적화된 게임입니다. 기기를 가로로 돌려주세요.',
      whatIsIt: '게임 소개',
      howToPlay: '플레이 방법',
      dossierTitle: '작품 정보',
      author: '개발자',
      version: '버전',
      sizeLabel: '용량',
      categoryLabel: '장르',
      controlsLabel: '조작 방식',
      builtWithLabel: '제작 도구',
      receiptLabel: '서명 영수증',
      viewLedger: '공개 원장 확인',
      backWeekly: '이번 호로 돌아가기',
    },
    archive: {
      title: '주간 아카이브',
      subtitle: '모든 발행 호수와 위변조 불가능한 Ed25519 공개 원장.',
      issueHeading: (n) => `제 ${String(n).padStart(3, '0')} 호`,
    },
    jam: {
      title: '1MB Jam 쇼케이스',
      subtitle: '1MB 이하의 순수 코드로 구현한 초경량 오프라인 게임.',
    },
    publishModal: {
      title: 'AI 코딩 도구로 원클릭 배포',
      subtitle: '4개 국어 메타데이터, 1280×800 커버, 오프라인 검증 및 서명 영수증까지 자동화.',
      mcpLabel: 'Claude Code / Cursor / Antigravity (MCP)',
      cliLabel: 'Codex / DeepSeek / 터미널 에이전트 (CLI + SKILL.md)',
      copy: '복사',
      copied: '복사됨',
      close: '닫기',
      note: '필수 규칙: ZIP ≤10MB, 100% 오프라인, 터치 지원, 4개 국어 설명.',
    },
    footer: {
      colophon: 'Gamelet · oncebench.com · 크리에이티브 웹 미니게임 주간지',
    },
  },
};

export const LOCALE_LABELS: Record<Locale, string> = {
  en: 'EN',
  zh: '中文',
  ja: '日本語',
  ko: '한국어',
};
