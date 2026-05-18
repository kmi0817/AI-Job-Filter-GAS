function myFunction() {
  processTodayJobEmails();
}

function processTodayJobEmails() {
  // 1. 검색 조건 설정
  const today = new Date();
  const formattedDate = Utilities.formatDate(
    today,
    Session.getScriptTimeZone(),
    "yyyy/MM/dd",
  );
  const searchQuery = `after:${formattedDate} (from:smartAI@jobkorea.co.kr OR from:recommend-noreply@mail.wantedlab.com)`;

  // 2. 검색 쿼리에 맞는 메일 스레드 패치
  const threads = GmailApp.search(searchQuery, 0, 10);

  if (threads.length === 0) {
    Logger.log("오늘 새로 들어온 채용 메일이 없습니다.");
    return;
  }

  Logger.log(`총 ${threads.length}개의 채용 메일 스레드를 발견했습니다.`);

  // 3. 스크립트 속성 패치
  const env = getEnvVariables();

  // 4. 각 메일 스레드 순회 처리
  threads.forEach((thread) => {
    processThread(thread, env);
  });
}

function processThread(thread, { geminiApiKey, notionToken, notionDbId }) {
  const messages = thread.getMessages();
  const lastMessage = messages[messages.length - 1];
  const bodyText = lastMessage.getPlainBody();

  const jobLinks = extractLinks(bodyText);

  if (jobLinks.length === 0) {
    Logger.log("추출된 채용 링크가 없습니다.");
    return;
  }

  // 1. 병렬 채용공고 웹 페이지 수집
  const responses = fetchMultipleWebPages(jobLinks);

  // 2. 병렬 AI 분석 요청
  const validJobs = bulkAnalyzeWithGemini(jobLinks, responses, geminiApiKey);

  // 3. 노션 등록 (순차 처리)
  validJobs.forEach((data) => {
    insertJobtoNotion(notionToken, notionDbId, data);
  });
}

function extractLinks(emailBody) {
  const patterns = [
    /View job: ([\S]+)\/?trackingId/g, // LinkedIn
    /보러 가기 > \([\s]+([\S]+)\s+\)/g, // Wanted 1
    /더 알아보기\s+<(\S+)>/g, // Wanted 2
    /공고 보러가기\s+<(\S+)>/g, // Jobkorea 1
    /\s+<(https:\/\/www\.jobkorea\.co\.kr\S+)>/g, // Jobkorea 2
  ];

  for (const pattern of patterns) {
    const links = [...emailBody.matchAll(pattern)].map((m) => m[1]);

    if (links.length > 0) {
      return [...new Set(links)];
    }
  }

  return [];
}

/**
 * 채용공고 링크에 접속해 본문을 읽어오는 함수
 */
function fetchMultipleWebPages(urls) {
  Logger.log(`총 ${urls.length}개 링크 크롤링 시작 (병렬)`);

  const requests = urls.map((url) => ({
    url: url,
    method: "GET",
    followRedirect: true,
    muteHttpExceptions: true,
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
    },
  }));

  return UrlFetchApp.fetchAll(requests);
}

/**
 * Gemini를 통해 채용공고를 조건에 맞게 필터링하고 필요한 정보들만 뽑아 JSON 배열로 반환하는 함수
 */
function bulkAnalyzeWithGemini(jobLinks, contentResponses, apiKey) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent?key=${apiKey}`;
  const requests = [];
  const validLinks = [];

  contentResponses.forEach((response, index) => {
    if (response.getResponseCode() !== 200) return;

    const cleanedContent = cleanHtmlText(response.getContentText());
    const prompt = buildPrompt(cleanedContent);

    requests.push({
      url: url,
      method: "POST",
      contentType: "application/json",
      payload: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
      muteHttpExceptions: true,
    });

    validLinks.push(jobLinks[index]);
  });

  if (requests.length === 0) return [];

  Logger.log(`총 ${requests.length}개 공고 병렬 분석 시작`);

  const responses = UrlFetchApp.fetchAll(requests);
  const validJobs = [];

  responses.forEach((response, index) => {
    try {
      if (response.getResponseCode() !== 200) {
        Logger.log(`AI 실패: ${response.getContentText()}`);
        return;
      }

      const resultText = JSON.parse(
        response.getContentText(),
      ).candidates[0].content.parts[0].text.trim();
      // Logger.log("Gemini 원본 응답:\n" + resultText);

      // 혹시 모를 마크다운 기호 제거 안전장치
      const result = JSON.parse(
        resultText
          .replace(/```json/g, "")
          .replace(/```/g, "")
          .trim(),
      );

      if (!result.isSkipped) {
        result["지원 페이지"] = validLinks[index];
        validJobs.push(result);

        Logger.log(`AI 분석 완료 (${result.기업명})`);
      }
    } catch (e) {
      Logger.log(`AI 결과 파싱 중 에러 발생: ${e.toString()}`);
    }
  });

  return validJobs;
}

/**
 * 노션의 채용공고DB에 등록하는 함수
 * 노션의 초당 3회 Rate Limit 때문에 순차 처리
 */
function insertJobtoNotion(token, id, data) {
  const url = "https://api.notion.com/v1/pages";
  const payload = {
    parent: { database_id: id },
    properties: {
      title: {
        title: [{ text: { content: data.기업명 || "회사명 없음" } }],
      },
      "지원 페이지": { url: data["지원 페이지"] },
      진행상태: { status: { name: "지원 전" } },
    },
  };

  if (!!data.마감일) {
    payload["properties"]["마감일"] = { date: { start: data.마감일 } };
  }

  if (!!data["신입/경력"]) {
    payload["properties"]["신입/경력"] = {
      select: { name: data["신입/경력"] },
    };
  }

  if (!!data.모집유형) {
    payload["properties"]["모집유형"] = { select: { name: data.모집유형 } };
  }

  if (!!data.직무) {
    payload["properties"]["직무"] = {
      rich_text: [{ text: { content: data.직무 } }],
    };
  }

  if (Array.isArray(data.기업구분) && data.기업구분.length > 0) {
    payload["properties"]["기업구분"] = {
      multi_select: data.기업구분.map((tag) => {
        return { name: tag.replace(/,/g, "") };
      }),
    };
  }

  const options = {
    method: "POST",
    headers: {
      Authorization: "Bearer " + token,
      "Notion-Version": "2022-06-28",
      "Content-Type": "application/json",
    },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true,
  };

  try {
    const response = UrlFetchApp.fetch(url, options);
    const responseCode = response.getResponseCode();

    if (responseCode === 200 || responseCode === 201) {
      Logger.log(`노션 등록 성공 (${data.기업명})`);
    } else {
      Logger.log(
        `노션 등록 실패 (${data.기업명}): ${responseCode} ${response.getContentText()}`,
      );
    }
  } catch (e) {
    Logger.log(`노션 등록 중 에러 발생: (${data.기업명}) ${e.toString()}`);
  }
}

function buildPrompt(jobDescription) {
  return `
당신은 채용 공고를 분석하여 규격화된 JSON 데이터를 생성하는 전문가입니다.
제공된 [공고내용]을 분석하여 반드시 요구하는 JSON 배열 포맷으로만 응답하세요. 마크다운 기호(\`\`\`)는 절대 포함하지 마세요.

[필터링 규칙]
다음 조건 중 하나라도 해당하면, 해당 공고 객체의 "isSkipped" 값을 true로 설정하고, 나머지 필드(기업명, 직무 등)는 모두 빈 문자열("") 또는 빈 객체로 채우세요.
- 요구 경력이 '4년 차 이상'인 경우 (단, 2년차~8년차처럼 3년차 이하가 포함된다면 허용, 경력 무관은 수용)
- C, C++, C#, .NET이 필수 자격 요건인 경우

[출력 포맷 예시]
{
  "isSkipped": false,
  "기업명": "무신사",
  "직무": "Backend Engineer",
  "마감일": "2026-06-30",
  "모집유형": "계약직",
  "기업구분": ["중소", "50인 미만"],
  "신입/경력": "무관"
}

[작성 지침]
1. 모집유형 종류: 계약직, 채용형인턴, 체험형인턴, 정규직 중 선택 (모르겠다면 공백)
2. 신입/경력 종류: 무관, 신입, 경력1년이상, 경력2년이상, 경력3년이상 중 선택. 예시: 2년차-7년차라면 최소 단위인 경력2년이상, 신입-2년차라면 신입 선택
3. 상시 채용이거나 마감일을 찾을 수 없다면 "마감일"은 null로 응답
4. 마감일 필드는 시간까지 명시돼 있다면 "YYYY-MM-DDTHH:mm+09:00" 포맷으로, 시간이 없다면 "YYYY-MM-DD" 포맷으로 작성
5. 채용공고에서 값을 찾을 수 없는 필드는 모두 null로 응답

[공고내용]
${jobDescription}`;
}

function cleanHtmlText(html) {
  return html
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function getEnvVariables() {
  const scriptProperties = PropertiesService.getScriptProperties();

  const geminiApiKey = scriptProperties.getProperty("GEMINI_API_KEY");
  const notionToken = scriptProperties.getProperty("NOTION_TOKEN");
  const notionDbId = scriptProperties.getProperty("NOTION_DB_ID");

  return { geminiApiKey, notionToken, notionDbId };
}
