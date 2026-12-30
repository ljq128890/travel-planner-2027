export function price(fen: number | null): string {
  if (fen === null) return '待确认';
  return fen === 0 ? '免费' : '¥' + (fen / 100).toLocaleString('zh-CN', { minimumFractionDigits: fen % 100 ? 2 : 0, maximumFractionDigits: 2 });
}
export function duration(minutes: number): string {
  const hours = Math.floor(minutes / 60), rest = minutes % 60;
  return [hours && hours + ' 小时', rest && rest + ' 分钟'].filter(Boolean).join(' ') || '0 分钟';
}
export function localTime(iso: string): string {
  return iso.slice(0, 10) + ' ' + iso.slice(11, 16);
}
export function zone(iso: string): string { return 'UTC' + (iso.endsWith('Z') ? '+00:00' : iso.slice(-6)); }

// 按各段当地日历日期标注跨日，耗时仍以接口为准。
export function dayLabel(start: string, end: string): string {
  const days = (Date.parse(end.slice(0, 10)) - Date.parse(start.slice(0, 10))) / 86400000;
  return days === 0 ? '' : days === 1 ? '次日' : days > 0 ? '+' + days + ' 天' : days + ' 天';
}
