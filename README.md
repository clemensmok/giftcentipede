# 人型禮物蜈蚣

兩個版本分開存放，可以同時喺 NAS 行。

## 版本 1：原版單機頁（後備）

- 頁面：`送禮人形蜈蚣.html`（內容冇改）
- Container：`v1/`
- 預設埠：`8088`
- 用法：主持人用一部電話抽籤，再逐個俾大家睇

```bash
cd v1
docker compose up -d --build
```

打開 `http://<NAS-IP>:8088`

## 版本 2：多人共用回合

- 程式：`v2/`
- 預設埠：`8089`
- 大家用自己電話打開同一條連結
- 每次只得一個人見到自己要送俾邊個
- 嗰個人撳「已送出」之後，收禮嗰位先會解鎖
- 唔依賴 Tailscale；之後如要用 Funnel 公開，只要將 Funnel 指去呢個埠

```bash
cd v2
docker compose up -d --build
```

打開 `http://<NAS-IP>:8089`

本機測試：

```bash
cd v2
npm test
PORT=8089 DATA_DIR=./data npm start
```

## 埠

| 版本 | 預設主機埠 | Container 埠 |
| --- | --- | --- |
| 版本 1 原版頁 | 8088 | 80 |
| 版本 2 共用回合 | 8089 | 8089 |

兩個預設埠唔會互相衝突。如果 8088 或 8089 已被佔用，用 `PORT=...` 改主機埠。
