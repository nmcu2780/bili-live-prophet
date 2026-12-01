// 授权小窗口：chrome.permissions.request 必须由用户在扩展页面里点击触发
export {};

const origin = new URLSearchParams(location.search).get('origin') ?? '';
const originEl = document.getElementById('origin')!;
const grant = document.getElementById('grant') as HTMLButtonElement;
const result = document.getElementById('result')!;
originEl.textContent = origin.replace('/*', '');
grant.disabled = !/^https?:\/\/[^/]+\/\*$/.test(origin);

grant.onclick = async () => {
  const ok = await chrome.permissions.request({ origins: [origin] });
  result.textContent = ok ? '已授权，回到直播间点「测试连接」即可。窗口即将关闭。' : '没有授权。';
  if (ok) setTimeout(() => window.close(), 1500);
};
