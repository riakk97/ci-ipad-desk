export const LANG_DIRECTIONS = {
  'en-zh': {
    id: 'en-zh',
    label: '英→中',
    srcBcp47: 'en-US',
    dgLang: 'en',
    sonioxLang: 'en',
    srcName: '英文',
    tgtName: '台灣繁體中文'
  },
  'zh-en': {
    id: 'zh-en',
    label: '中→英',
    srcBcp47: 'zh-TW',
    dgLang: 'zh-TW',
    sonioxLang: 'zh',
    srcName: '繁體中文',
    tgtName: '英文'
  },
  'fr-zh': {
    id: 'fr-zh',
    label: '法→中',
    srcBcp47: 'fr-FR',
    dgLang: 'fr',
    sonioxLang: 'fr',
    srcName: '法文',
    tgtName: '台灣繁體中文'
  },
  'ko-zh': {
    id: 'ko-zh',
    label: '韓→中',
    srcBcp47: 'ko-KR',
    dgLang: 'ko',
    sonioxLang: 'ko',
    srcName: '韓文',
    tgtName: '台灣繁體中文'
  }
};

export const DEFAULT_GLOSSARY = [
  { id: 'g-1', source: 'EUV lithography', target: '極紫外光微影' },
  { id: 'g-2', source: 'supply chain resilience', target: '供應鏈韌性' },
  { id: 'g-3', source: 'CoWoS', target: '先進封裝 CoWoS' },
  { id: 'g-4', source: '2nm node', target: '2奈米製程節點' },
  { id: 'g-5', source: 'yield rate', target: '良率' },
  { id: 'g-6', source: 'Scope 3 emissions', target: '範疇三排放' },
  { id: 'g-7', source: 'CBAM', target: '歐盟碳邊境調整機制' },
  { id: 'g-8', source: 'PPA', target: '再生能源購電協議' },
  { id: 'g-9', source: 'sovereign AI', target: '主權 AI' },
  { id: 'g-10', source: 'edge inference', target: '邊緣推論' },
  { id: 'g-11', source: 'CapEx', target: '資本支出' },
  { id: 'g-12', source: 'CAGR', target: '年複合成長率' }
];

export const DEFAULT_SCRIPT_PARAGRAPHS = [
  {
    id: 'p-1',
    slidePage: 1,
    interpreted: false,
    text: 'Good morning everyone, and welcome to the 2026 Asia-Pacific Sustainable Semiconductor Summit. For fiscal year 2026, our total CapEx reaches USD 4.8 billion, up 32.5% YoY. These investments directly accelerate EUV lithography upgrades and regional supply chain resilience, with full qualification targeted by 2026 Q4.'
  },
  {
    id: 'p-2',
    slidePage: 2,
    interpreted: false,
    text: 'Turning to operational execution on slide two, our CoWoS advanced packaging output has scaled to 12,500 wafers/month across the Southern Science Park. Meanwhile, the 2nm node pilot line reached a 94.2% yield rate, supported by NT$ 38.6 billion in dedicated local inspection tooling.'
  },
  {
    id: 'p-3',
    slidePage: 3,
    interpreted: false,
    text: 'On sustainability and compliance, we are fully aligned with European CBAM reporting requirements. Our roadmap targets a 45% reduction in Scope 3 emissions by 2030, backed by a €850 million green transition fund and multi-year renewable PPA contracts covering 1.2 GW of offshore wind and solar power.'
  },
  {
    id: 'p-4',
    slidePage: 4,
    interpreted: false,
    text: 'Looking ahead to 2027, analyst forecasts point to an 18.4% CAGR in regional AI demand through 2030. To capture sovereign AI ecosystems, we will expand edge inference silicon capacity by 3.2x and host our next joint foundry briefing on March 15, 2027.'
  }
];

export const MOCK_SPEECH_STEPS = {
  'en-zh': [
    {
      interim: 'Good morning everyone, our total CapEx reaches USD 4.8 billion…',
      text: 'Good morning everyone, for fiscal year 2026 our total CapEx reaches USD 4.8 billion, up 32.5% YoY, strengthening EUV lithography and supply chain resilience before 2026 Q4.',
      translation: '各位早安，2026 會計年度我們的總資本支出達 48 億美元，年增 32.5%，並於 2026 年第四季前強化極紫外光微影與供應鏈韌性。',
      aiTerms: [
        { src: 'fiscal year', tgt: '會計年度' },
        { src: 'YoY', tgt: '年增率' },
        { src: 'strengthening', tgt: '強化' }
      ]
    },
    {
      interim: 'Turning to operational execution, CoWoS output reached 12,500 wafers/month…',
      text: 'Turning to slide two, our CoWoS capacity has scaled to 12,500 wafers/month, and our 2nm node pilot line hit a 94.2% yield rate backed by NT$ 38.6 billion in local investment.',
      translation: '請看第二頁簡報，我們的先進封裝 CoWoS 產能已擴增至每月 12,500 片晶圓，2奈米製程節點試產線良率達 94.2%，並投入新台幣 386 億元建置本地檢測設備。',
      aiTerms: [
        { src: 'pilot line', tgt: '試產線' },
        { src: 'wafers/month', tgt: '片晶圓／月' },
        { src: 'scaled to', tgt: '擴增至' }
      ]
    },
    {
      interim: 'For European CBAM compliance, we target 45% lower Scope 3 emissions…',
      text: 'To meet European CBAM standards, we aim to cut Scope 3 emissions by 45% by 2030 using our €850 million green fund and 1.2 GW of renewable PPA contracts.',
      translation: '為符合歐盟碳邊境調整機制標準，我們目標在 2030 年前減少 45% 範疇三排放，並投入 8.5 億歐元綠色轉型基金與簽署 1.2 GW 再生能源購電協議。',
      aiTerms: [
        { src: 'green fund', tgt: '綠色轉型基金' },
        { src: 'renewable', tgt: '再生能源' }
      ]
    },
    {
      interim: 'Before the Q&A, let me share a quick personal anecdote about the night market…',
      text: 'Before I jump back to the charts, let me tell a quick personal joke about getting stuck in rain outside a Taipei coffee shop looking for an umbrella and dumplings.',
      translation: '在回到圖表之前，先分享一個我昨天在台北咖啡廳外面躲雨找雨傘順便買水餃的小插曲。',
      aiTerms: [
        { src: 'stuck in rain', tgt: '被困在雨中' },
        { src: 'dumplings', tgt: '水餃' }
      ]
    },
    {
      interim: 'Looking ahead to 2027, 18.4% CAGR and sovereign AI demand…',
      text: 'Looking ahead to 2027, forecasts show an 18.4% CAGR through 2030. We are scaling edge inference output by 3.2x for sovereign AI ahead of March 15, 2027.',
      translation: '展望 2027 年，市場預估到 2030 年的年複合成長率達 18.4%。我們將在 2027 年 3 月 15 日前，把主權 AI 所需的邊緣推論晶片產能擴大至 3.2 倍。',
      aiTerms: [
        { src: 'forecasts', tgt: '預測' },
        { src: 'scaling output', tgt: '擴充產出' }
      ]
    }
  ],
  'zh-en': [
    {
      interim: '各位來賓早安，2026 年度資本支出達 48 億美元…',
      text: '各位來賓早安，2026 會計年度我們的資本支出達 USD 4.8 billion，較去年成長 32.5%，聚焦極紫外光微影與供應鏈韌性。',
      translation: 'Good morning everyone. Our FY2026 CapEx reaches USD 4.8 billion, up 32.5% YoY, focused on EUV lithography and supply chain resilience.',
      aiTerms: [
        { src: '會計年度', tgt: 'fiscal year' },
        { src: '聚焦', tgt: 'focused on' }
      ]
    },
    {
      interim: '先進封裝 CoWoS 每月產能達 12,500 片…',
      text: '目前先進封裝 CoWoS 月產能提升至 12,500 wafers/month，2奈米製程節點試產良率來到 94.2%，本地投資額達 NT$ 38.6 billion。',
      translation: 'Our CoWoS capacity has scaled to 12,500 wafers per month, while our 2nm node pilot achieved a 94.2% yield rate with NT$ 38.6 billion invested locally.',
      aiTerms: [
        { src: '月產能', tgt: 'monthly capacity' },
        { src: '試產', tgt: 'pilot run' }
      ]
    },
    {
      interim: '在歐盟碳邊境調整機制方面…',
      text: '為因應歐盟碳邊境調整機制規範，我們承諾 2030 年前降低 45% 範疇三排放，並簽署總計 1.2 GW 的再生能源購電協議。',
      translation: 'To comply with CBAM regulations, we pledge to cut Scope 3 emissions by 45% by 2030 and have signed 1.2 GW of renewable PPAs.',
      aiTerms: [
        { src: '規範', tgt: 'regulations' },
        { src: '承諾', tgt: 'pledge to' }
      ]
    }
  ],
  'fr-zh': [
    {
      interim: 'Bonjour à tous, nos dépenses CapEx atteignent 4,8 milliards de dollars…',
      text: 'Bonjour à tous, nos CapEx pour 2026 atteignent USD 4.8 billion, en hausse de 32.5%, afin de renforcer la EUV lithography et la supply chain resilience.',
      translation: '各位早安，我們 2026 年資本支出達 48 億美元，成長 32.5%，藉此強化極紫外光微影與供應鏈韌性。',
      aiTerms: [
        { src: 'en hausse de', tgt: '年增／成長' },
        { src: 'renforcer', tgt: '強化' }
      ]
    },
    {
      interim: 'Pour la conformité CBAM européenne, réduction de 45%…',
      text: 'Pour la conformité CBAM, nous visons une réduction de 45% des Scope 3 emissions d’ici 2030 grâce à un fonds vert de €850 million et des contrats PPA.',
      translation: '為符合歐盟碳邊境調整機制，我們目標在 2030 年前透過 8.5 億歐元綠色基金與再生能源購電協議減少 45% 範疇三排放。',
      aiTerms: [
        { src: 'conformité', tgt: '合規' },
        { src: 'fonds vert', tgt: '綠色基金' }
      ]
    }
  ],
  'ko-zh': [
    {
      interim: '안녕하세요 여러분, 2026년 CapEx 투자 규모는…',
      text: '안녕하세요 여러분, 2026년 총 CapEx는 USD 4.8 billion으로 전년 대비 32.5% 증가했으며 EUV lithography와 supply chain resilience에 집중합니다.',
      translation: '各位好，2026 年總資本支出為 48 億美元，年增 32.5%，聚焦極紫外光微影與供應鏈韌性。',
      aiTerms: [
        { src: '전년 대비', tgt: '較去年同期' },
        { src: '증가', tgt: '增加／成長' }
      ]
    },
    {
      interim: '또한 CoWoS 생산량은 월 12,500장이며…',
      text: 'CoWoS 생산량은 12,500 wafers/month로 확대되었으며 2nm node 수율(yield rate)은 94.2%를 기록했습니다.',
      translation: '先進封裝 CoWoS 產能已擴至每月 12,500 片晶圓，2奈米製程節點良率達 94.2%。',
      aiTerms: [
        { src: '생산량', tgt: '產量' },
        { src: '수율', tgt: '良率' }
      ]
    }
  ]
};

export const SAMPLE_PDF_URL = './assets/sample-deck.pdf';
export const SAMPLE_PDF_NAME = 'sample-deck.pdf';
