import dotenv from 'dotenv';

dotenv.config();

const defaultTestDbUrl =
  'postgresql://krikbuzz:krikbuzz_dev_password@localhost:5432/krikbuzz_test?schema=public';

process.env.NODE_ENV = 'test';
process.env.LOG_LEVEL = 'silent';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || defaultTestDbUrl;
process.env.JWT_SECRET =
  process.env.TEST_JWT_SECRET || 'krikbuzz_test_jwt_secret_at_least_32_characters_long';
process.env.JWT_EXPIRES_IN = '1h';
process.env.BCRYPT_ROUNDS = '4';
process.env.SIMULATOR_ENABLED = 'false';
process.env.ADMIN_EMAIL = '';
process.env.ADMIN_PASSWORD = '';
process.env.AI_PROVIDER = 'none';
process.env.GEMINI_API_KEY = '';
process.env.AI_API_KEY = '';
process.env.COMMENTARY_WORKER_ENABLED = 'false';
