function myFunction() {}

function getEnvVariables() {
  const scriptProperties = PropertiesService.getScriptProperties();

  const geminiApiKey = scriptProperties.getProperty("GEMINI_API_KEY");
  const notionToken = scriptProperties.getProperty("NOTION_TOKEN");
  const notionDbId = scriptProperties.getProperty("NOTION_DB_ID");

  return { geminiApiKey, notionToken, notionDbId };
}
