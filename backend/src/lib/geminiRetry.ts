const MAX_ATTEMPTS = 5;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function retryGemini<T>(
  operation: () => Promise<T>,
  wait: (ms: number) => Promise<void> = sleep
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await operation();
    } catch (error) {
      const status =
        typeof error === 'object' && error !== null && 'status' in error && typeof error.status === 'number'
          ? error.status
          : undefined;
      if (status !== 503 || attempt >= MAX_ATTEMPTS - 1) throw error;

      const delay = Math.min(500 * 2 ** attempt, 4000);
      await wait(delay + Math.floor(Math.random() * delay * 0.25));
    }
  }
}
