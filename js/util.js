/* 餐酒館 POS：共用工具（字串跳脫、金額、日期時間、下載檔案） */
(function () {
  'use strict';
  const POS = (window.POS = window.POS || {});
  POS.views = POS.views || {};
  /** 版號：修改 POS 檔案時要和 sw.js 的 VERSION 一起改 */
  POS.VERSION = '0.11.1';

  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  /** 放進 HTML 前一律跳脫，避免品名等文字破壞畫面 */
  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, (c) => ESC[c]);
  }

  function num(n) {
    return Math.round(Number(n) || 0).toLocaleString('zh-TW');
  }
  function money(n) {
    const v = Math.round(Number(n) || 0);
    return (v < 0 ? '-NT$' : 'NT$') + Math.abs(v).toLocaleString('zh-TW');
  }

  function uid(prefix) {
    return (prefix || 'id') + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }
  function fmtDate(d) {
    d = d instanceof Date ? d : new Date(d);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function fmtTime(ts) {
    const d = new Date(ts);
    return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }
  function fmtDateTime(ts) {
    return fmtDate(ts) + ' ' + fmtTime(ts);
  }
  function parseDate(str) {
    const p = String(str).split('-').map(Number);
    return new Date(p[0], p[1] - 1, p[2]);
  }
  function addDays(str, n) {
    const d = parseDate(str);
    d.setDate(d.getDate() + n);
    return fmtDate(d);
  }
  /** 營業日：凌晨切換時間之前結帳的單算前一天（餐酒館常營業到半夜） */
  function businessDate(ts, cutoffHour) {
    return fmtDate(new Date(ts - (Number(cutoffHour) || 0) * 3600000));
  }
  function weekday(str) {
    return '日一二三四五六'.charAt(parseDate(str).getDay());
  }
  function minutesSince(ts) {
    return Math.max(0, Math.floor((Date.now() - ts) / 60000));
  }
  function fmtDuration(mins) {
    if (mins < 60) return mins + ' 分';
    return Math.floor(mins / 60) + ' 時 ' + pad2(mins % 60) + ' 分';
  }
  function toInt(v, fallback) {
    const n = parseInt(String(v == null ? '' : v).replace(/[,\s]/g, ''), 10);
    return Number.isFinite(n) ? n : fallback === undefined ? 0 : fallback;
  }
  function sortBy(arr, key) {
    return arr.slice().sort((a, b) => (a[key] || 0) - (b[key] || 0));
  }
  function stationName(station) {
    if (station === 'bar') return '吧台';
    if (station === 'none') return '不出單';
    return '廚房';
  }
  function isCash(method) {
    return String(method).indexOf('現金') >= 0;
  }

  /** 讓瀏覽器下載一個檔案（備份、CSV） */
  function download(filename, text, mime) {
    const blob = new Blob([text], { type: mime || 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  /** 產生 Excel 打得開的 CSV（加 BOM 才不會中文亂碼） */
  function toCSV(rows) {
    return (
      '﻿' +
      rows
        .map((row) =>
          row
            .map((cell) => {
              let s = String(cell == null ? '' : cell);
              if (typeof cell === 'string' && /^[=+@]/.test(s)) s = "'" + s; // 避免被 Excel 當成公式
              return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
            })
            .join(',')
        )
        .join('\r\n')
    );
  }

  POS.util = {
    esc, num, money, uid, pad2, fmtDate, fmtTime, fmtDateTime, parseDate, addDays,
    businessDate, weekday, minutesSince, fmtDuration, toInt, sortBy, stationName, isCash,
    download, toCSV,
  };
})();
