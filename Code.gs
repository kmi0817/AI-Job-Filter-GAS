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
  const threads = GmailApp.search(searchQuery, 0, 1);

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

function getEnvVariables() {
  const scriptProperties = PropertiesService.getScriptProperties();

  const geminiApiKey = scriptProperties.getProperty("GEMINI_API_KEY");
  const notionToken = scriptProperties.getProperty("NOTION_TOKEN");
  const notionDbId = scriptProperties.getProperty("NOTION_DB_ID");

  return { geminiApiKey, notionToken, notionDbId };
}
