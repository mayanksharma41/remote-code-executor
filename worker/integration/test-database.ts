export function getTestDatabaseUrl(value: string | undefined): URL {
  if (!value) throw new Error("Set TEST_DATABASE_URL in the shell");
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Invalid TEST_DATABASE_URL");
  }
  if (
    url.protocol !== "postgresql:" ||
    !["127.0.0.1", "localhost"].includes(url.hostname) ||
    !url.port ||
    url.port === "5432" ||
    !/^\/rce_test_[0-9a-f]{12}$/.test(url.pathname) ||
    url.search ||
    url.hash
  ) {
    throw new Error("TEST_DATABASE_URL must point to this run's disposable local test database");
  }
  return url;
}
