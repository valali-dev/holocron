// Runs the job now and then at every full minute, never two at a time.
export function everyMinute(job) {
  const run = () => job()
    .catch((err) => console.error('The check of this minute failed:', err.message))
    .finally(() => setTimeout(run, 60000 - (Date.now() % 60000)));
  run();
}
