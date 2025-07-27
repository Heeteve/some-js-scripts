// ==UserScript==
// @name         R6 Market 筛选高亮
// @namespace    http://tampermonkey.net/
// @version      1.2
// @description  筛选出最高价<=2000和贩售订单数<=10的商品
// @author       Heeteve
// @include      https://overlay.cdn.ubisoft.com/*
// @grant        none
// @run-at       document-end
// ==/UserScript==

(function () {
    'use strict';

    // 价格扫描函数
    function scanPrices() {
        console.log("#scanPrices");
        const spans = document.querySelectorAll('span[data-testid="price-tag-value"]');
        spans.forEach(span => {
            const text = span.textContent.trim();
            const match = text.match(/^([\d,\.]+)\s*-\s*([\d,\.]+)$/);
            if (match) {
                const x = parseFloat(match[1].replace(/,/g, ''));
                const y = parseFloat(match[2].replace(/,/g, ''));
                if (!isNaN(x) && !isNaN(y) && y <= 2000) {
                    span.style.color = "yellow";
                    span.style.fontSize = '32px';
                    span.style.fontWeight = "bold";
                }
            }
        });
    }

    // 订单数扫描函数
    function scanOrder() {
        console.log("#scanOrder");
        const spans = document.querySelectorAll("span");
        spans.forEach(span => {
            if (span.textContent.trim() === "販售訂單") {
                // 查找下一个 span 中的 <p> 元素
                const nextSpan = span.nextElementSibling;
                if (nextSpan) {
                    const p = nextSpan.querySelector("p");
                    if (p) {
                        const count = parseInt(p.textContent.trim(), 10);
                        if (!isNaN(count) && count < 15) {
                            p.style.color = "red";
                            p.style.fontSize = '28px';
                            p.style.fontWeight = "bold";
                        }
                    }
                }
            }
        });
    }

    // 防抖函数（1秒）
    function debounce(func, delay = 1000) {
        let timer;
        return function () {
            clearTimeout(timer);
            timer = setTimeout(func, delay);
        };
    }

    // 页面变动自动扫描
    const observer = new MutationObserver(debounce(() => {
        scanPrices();
        scanOrder();
    }, 1000));

    observer.observe(document.body, {
        childList: true,
        subtree: true
    });

})();
