export function controlledRenderer() {
  const jobs: Array<{
    id: string;
    resolve: (value: string) => void;
    reject: (error: Error) => void;
  }> = [];

  function render(id: string) {
    return new Promise<string>((resolve, reject) => {
      jobs.push({ id, resolve, reject });
    });
  }

  return { jobs, render };
}
