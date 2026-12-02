import mongoose from 'mongoose';
import { config } from './config';
import { createApp } from './app';

async function main() {
  mongoose.set('strictQuery', true);
  await mongoose.connect(config.MONGODB_URI, { serverSelectionTimeoutMS: 15000 });
  console.log('MongoDB подключена');
  await mongoose.connection.syncIndexes().catch((e) => console.warn('syncIndexes:', e.message));

  const app = createApp();
  const server = app.listen(config.PORT, () => console.log(`API запущен на порту ${config.PORT}`));

  const shutdown = (signal: string) => {
    console.log(`${signal}: останавливаю сервер`);
    server.close(async () => {
      await mongoose.disconnect();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((e) => {
  console.error('Не удалось запустить сервер:', e);
  process.exit(1);
});
