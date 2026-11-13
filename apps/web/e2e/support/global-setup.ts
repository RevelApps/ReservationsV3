import { startEnvironment } from './environment';

export default async function globalSetup() {
  await startEnvironment();
}
