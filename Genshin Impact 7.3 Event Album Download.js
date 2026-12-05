// ==UserScript==
// @name         果壳里的提瓦特纪念册原图下载
// @namespace    local.mihoyo.album.original-images
// @version      1.0.4
// @description  收集活动页加载的米游社相册图片，并打包下载去除缩放参数后的原图
// @match        https://act.mihoyo.com/ys/event/e20261204album/*
// @run-at       document-start
// @grant        GM_xmlhttpRequest
// @connect      fastcdn.mihoyo.com
// ==/UserScript==

(() => {
  'use strict';

  const IMAGE_PREFIX = 'https://fastcdn.mihoyo.com/mi18n/hk4e_cn/m20261010hy1hps9zwg/upload/';
  const images = new Set();
  let button;
  let busy = false;
  let readyArchive = null;

  function normalizeImageUrl(input) {
    if (!input) return null;
    let raw = String(input).trim().replace(/[\u00a0\s]+$/g, '');
    try {
      const url = new URL(raw, location.href);
      if (!url.href.startsWith(IMAGE_PREFIX)) return null;
      url.searchParams.delete('x-oss-process');
      url.hash = '';
      return url.href;
    } catch {
      return null;
    }
  }

  function collect(input) {
    const url = normalizeImageUrl(input);
    if (!url || images.has(url)) return;
    images.add(url);
    updateButton();
  }

  // Record URL strings and Request objects passed to fetch, without changing the request.
  const originalFetch = window.fetch;
  window.fetch = function (input, init) {
    try {
      collect(typeof input === 'string' || input instanceof URL ? input : input && input.url);
    } catch (_) {}
    return originalFetch.apply(this, arguments);
  };

  // XHR URLs are available at open(), before the request is sent.
  const originalOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url) {
    try { collect(url); } catch (_) {}
    return originalOpen.apply(this, arguments);
  };

  function updateButton() {
    if (!button) return;
    if (busy) button.textContent = `正在打包… (${images.size})`;
    else if (readyArchive) button.textContent = `保存 ZIP (${(readyArchive.size / 1048576).toFixed(1)} MB)`;
    else button.textContent = `下载原图 ZIP (${images.size})`;
  }

  function mountButton() {
    if (button || !document.documentElement) return;
    button = document.createElement('button');
    button.type = 'button';
    button.textContent = '下载原图 ZIP (0)';
    Object.assign(button.style, {
      position: 'fixed', right: '18px', bottom: '18px', zIndex: '2147483647',
      padding: '11px 16px', border: '0', borderRadius: '8px',
      background: '#1677ff', color: '#fff', font: 'bold 14px/1.2 sans-serif',
      boxShadow: '0 3px 12px #0005', cursor: 'pointer'
    });
    button.addEventListener('click', downloadZip);
    (document.body || document.documentElement).appendChild(button);
  }

  function setStatus(message) {
    if (button) button.textContent = message;
  }

  function requestBlob(url) {
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method: 'GET',
        url,
        responseType: 'blob',
        timeout: 60000,
        onload: response => {
          if (response.status >= 200 && response.status < 300 && response.response) {
            resolve(response.response);
          } else {
            reject(new Error(`HTTP ${response.status}`));
          }
        },
        onerror: () => reject(new Error('网络请求失败')),
        ontimeout: () => reject(new Error('请求超时'))
      });
    });
  }

  function safeFilename(url, index) {
    const name = decodeURIComponent(new URL(url).pathname.split('/').pop() || `image-${index}.jpg`);
    return name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_') || `image-${index}.jpg`;
  }

  const crcTable = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      table[n] = c >>> 0;
    }
    return table;
  })();

  async function crc32Blob(blob, onBytes) {
    let crc = 0xffffffff;
    const reader = blob.stream().getReader();
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        for (let i = 0; i < value.length; i++) crc = crcTable[(crc ^ value[i]) & 0xff] ^ (crc >>> 8);
        onBytes(value.length);
      }
    } finally {
      reader.releaseLock();
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function dosDateTime(date) {
    const year = Math.max(1980, date.getFullYear());
    return {
      time: (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1),
      date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate()
    };
  }

  function zipHeader(length, fields) {
    const bytes = new Uint8Array(length);
    const view = new DataView(bytes.buffer);
    fields(view);
    return bytes;
  }

  async function buildStoredZip(entries) {
    if (entries.length > 65535) throw new Error('图片数量超过 ZIP 格式上限');
    const encoder = new TextEncoder();
    const parts = [];
    const central = [];
    let offset = 0;
    let scanned = 0;
    const totalBytes = entries.reduce((sum, entry) => sum + entry.blob.size, 0);
    const stamp = dosDateTime(new Date());

    for (let index = 0; index < entries.length; index++) {
      const { name, blob } = entries[index];
      if (blob.size > 0xffffffff || offset > 0xffffffff) throw new Error('图片总大小超过普通 ZIP 格式上限（4 GB）');
      const nameBytes = encoder.encode(name);
      if (nameBytes.length > 65535) throw new Error('文件名过长，无法写入 ZIP');
      setStatus(`校验图片 ${index + 1}/${entries.length}…`);
      const crc = await crc32Blob(blob, amount => {
        scanned += amount;
        if (totalBytes > 0) setStatus(`校验图片 ${index + 1}/${entries.length}… ${Math.floor(scanned / totalBytes * 100)}%`);
      });
      const size = blob.size;
      const local = zipHeader(30 + nameBytes.length, view => {
        view.setUint32(0, 0x04034b50, true); view.setUint16(4, 20, true);
        view.setUint16(6, 0x0800, true); view.setUint16(8, 0, true);
        view.setUint16(10, stamp.time, true); view.setUint16(12, stamp.date, true);
        view.setUint32(14, crc, true); view.setUint32(18, size, true); view.setUint32(22, size, true);
        view.setUint16(26, nameBytes.length, true); view.setUint16(28, 0, true);
      });
      local.set(nameBytes, 30);
      parts.push(local, blob);

      const directory = zipHeader(46 + nameBytes.length, view => {
        view.setUint32(0, 0x02014b50, true); view.setUint16(4, 20, true); view.setUint16(6, 20, true);
        view.setUint16(8, 0x0800, true); view.setUint16(10, 0, true);
        view.setUint16(12, stamp.time, true); view.setUint16(14, stamp.date, true);
        view.setUint32(16, crc, true); view.setUint32(20, size, true); view.setUint32(24, size, true);
        view.setUint16(28, nameBytes.length, true); view.setUint16(30, 0, true);
        view.setUint16(32, 0, true); view.setUint16(34, 0, true); view.setUint16(36, 0, true);
        view.setUint32(38, 0, true); view.setUint32(42, offset, true);
      });
      directory.set(nameBytes, 46);
      central.push(directory);
      offset += local.length + size;
      if (offset > 0xffffffff) throw new Error('ZIP 文件超过普通 ZIP 格式上限（4 GB）');
    }

    const centralOffset = offset;
    const centralSize = central.reduce((sum, part) => sum + part.length, 0);
    if (centralOffset + centralSize > 0xffffffff) throw new Error('ZIP 目录超过普通 ZIP 格式上限（4 GB）');
    parts.push(...central);
    const end = zipHeader(22, view => {
      view.setUint32(0, 0x06054b50, true); view.setUint16(4, 0, true); view.setUint16(6, 0, true);
      view.setUint16(8, entries.length, true); view.setUint16(10, entries.length, true);
      view.setUint32(12, centralSize, true); view.setUint32(16, centralOffset, true);
      view.setUint16(20, 0, true);
    });
    parts.push(end);
    return new Blob(parts, { type: 'application/zip' });
  }

  async function downloadZip() {
    if (busy) return;
    if (readyArchive) {
      const archive = readyArchive;
      const objectUrl = URL.createObjectURL(archive);
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = `米游社相册原图_${new Date().toISOString().replace(/[:.]/g, '-')}.zip`;
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      link.remove();
      readyArchive = null;
      setTimeout(() => URL.revokeObjectURL(objectUrl), 10 * 60 * 1000);
      setStatus('已触发 ZIP 下载');
      setTimeout(updateButton, 3500);
      return;
    }
    if (!images.size) {
      setStatus('暂未收集到图片');
      setTimeout(updateButton, 1800);
      return;
    }
    busy = true;
    updateButton();
    const urls = [...images];
    const entries = [];
    const usedNames = new Map();
    let completed = 0;
    let failed = 0;
    let cursor = 0;

    async function worker() {
      while (cursor < urls.length) {
        const index = cursor++;
        const url = urls[index];
        try {
          const blob = await requestBlob(url);
          const base = safeFilename(url, index + 1);
          const count = (usedNames.get(base) || 0) + 1;
          usedNames.set(base, count);
          const dot = base.lastIndexOf('.');
          const name = count === 1 ? base : `${dot > 0 ? base.slice(0, dot) : base} (${count})${dot > 0 ? base.slice(dot) : ''}`;
          entries.push({ name, blob });
          completed++;
        } catch (error) {
          failed++;
          console.warn('[相册原图下载] 下载失败：', url, error);
        }
        setStatus(`下载中 ${completed + failed}/${urls.length}`);
      }
    }

    try {
      await Promise.all(Array.from({ length: Math.min(4, urls.length) }, worker));
      if (!completed) throw new Error('所有图片下载均失败');
      setStatus('图片下载完成，正在校验并生成 ZIP…');
      const archive = await buildStoredZip(entries);
      readyArchive = archive;
      setStatus(`ZIP 已生成（${(archive.size / 1048576).toFixed(1)} MB），再点按钮保存。${failed ? `失败 ${failed} 张。` : ''}`);
    } catch (error) {
      console.error('[相册原图下载]', error);
      setStatus(`打包失败：${error.message}`);
    } finally {
      busy = false;
      setTimeout(updateButton, 3500);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mountButton, { once: true });
  } else {
    mountButton();
  }
  // At document-start, DOMContentLoaded normally handles this. This observer also covers unusual page lifecycles.
  new MutationObserver(mountButton).observe(document, { childList: true, subtree: true });
})();
