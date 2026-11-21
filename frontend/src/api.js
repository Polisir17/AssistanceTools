export async function api(path, options = {}, fetcher = fetch) {
  const response = await fetcher(`/api${path}`, { ...options, headers: { 'X-Ops-Request': '1', ...options.headers } });
  let body;
  try { body = await response.json(); } catch { throw new Error('服务返回异常，请确认 Java 后端已启动。'); }
  if (!response.ok) {
    const error = new Error(body.message || '请求失败，请重试。');
    error.status = response.status; error.data = body;
    throw error;
  }
  return body;
}
export async function operation(path, onWaiting, request = api, delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))) {
  const { jobId } = await request(path, { method: 'POST' });
  if (!jobId) throw new Error('服务未返回任务编号。');
  return waitForJob(jobId, onWaiting, request, delay);
}
async function waitForJob(jobId, onWaiting, request, delay) {
  while (true) {
    await delay(500);
    const job = await request(`/jobs/${jobId}`);
    if (job.status === 'success' || job.status === 'cancelled' || job.status === 'conflict') return job;
    if (job.status === 'error') throw new Error(job.message || '操作失败。');
    onWaiting?.(job);
  }
}

export async function exportPrepared(sessionId, confirmOverwrite, request = api, onWaiting, delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))) {
  const path = `/sessions/${sessionId}/export`;
  async function start(url) {
    const result = await request(url, { method: 'POST' });
    return result.jobId ? waitForJob(result.jobId, onWaiting, request, delay) : result;
  }
  let collision;
  try {
    const result = await start(path);
    if (result.status !== 'conflict') return result;
    collision = result;
  }
  catch (error) {
    if (error.status !== 409 || !error.data?.requiresOverwrite) throw error;
    collision = error.data;
  }
  if (!await confirmOverwrite(collision.path)) return { status: 'cancelled', message: '已取消覆盖，导入的文件仍可再次导出。' };
  return start(`${path}?overwrite=true`);
}
