import "dotenv/config";

if (!process.env.TEST_DATABASE_URL) {
  throw new Error("TEST_DATABASE_URL is required for integration tests");
}

// The application DB module reads DATABASE_URL.
// During tests, redirect it to the explicitly configured test connection.
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
