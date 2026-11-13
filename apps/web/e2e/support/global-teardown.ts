import { stopEnvironment } from './environment';

export default async function globalTeardown() {
  await stopEnvironment();
}
