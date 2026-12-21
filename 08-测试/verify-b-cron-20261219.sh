#!/usr/bin/env bash
# B 组跨日 Cron 复验脚本（第 2 轮测试遗留 TC2-B-001/002/003 + R2-1/R2-2 终局复核）
# 执行窗口：2026-12-22 08:30 之后（Cron 每日 8:30 触发；原 12-19 窗口因跨会话无宿主进程错过，造数已平移至 12-22 基准）
# 前置：①后端 dev server 已保持运行过 08:30 ②B 组合同 60472~60478 在库（end_date 已按 12-22 基准平移：60472=2027-02-20/60473=2027-01-21/60474=2026-12-29/60475=2026-12-22/60476=2026-12-15）
# 用法：bash 08-测试/verify-b-cron-20261219.sh
set -uo pipefail

PSQL="docker exec house-pro-postgres psql -U postgres -d house_pro -t -A -c"
API="http://localhost:3000/api"
PASS=0; FAIL=0

ck() { # ck <名称> <预期> <实际>
  if [ "$2" = "$3" ]; then echo "PASS  $1（$3）"; PASS=$((PASS+1));
  else echo "FAIL  $1：预期 [$2] 实际 [$3]"; FAIL=$((FAIL+1)); fi
}

echo "== 前置探活 =="
SRV=$(curl -s -o /dev/null -w "%{http_code}" -X POST "$API/auth/login" \
  -H 'Content-Type: application/json' -d '{"mobile":"super_admin","password":"123456"}' || echo 000)
if [ "$SRV" != "201" ]; then echo "BLOCKED 后端不可达（$SRV）——Cron 未触发则整体顺延一日"; exit 1; fi
echo "后端可达（$SRV）"

echo ""
echo "== TC2-B-001 五节点命中（预期 5 行 reminder：60472→60 / 60473→30 / 60474→7 / 60475→0 / 60476→-7）=="
ROWS=$($PSQL "SELECT count(*) FROM ec_reminder WHERE contract_id IN (60472,60473,60474,60475,60476)")
ck "reminder 总行数" 5 "$ROWS"
MAP=$($PSQL "SELECT string_agg(contract_id||':'||node, ',' ORDER BY contract_id) FROM ec_reminder WHERE contract_id IN (60472,60473,60474,60475,60476)")
ck "节点映射" "60472:60,60473:30,60474:7,60475:0,60476:-7" "$MAP"
STAT=$($PSQL "SELECT count(*) FROM ec_reminder WHERE contract_id IN (60472,60473,60474,60475,60476) AND status='sent'")
ck "status=sent" 5 "$STAT"
NTF=$($PSQL "SELECT count(*) FROM ec_notification WHERE type='contract_expire' AND recipient_employee_id=1 AND title ~ 'HT-ZL-20261218-00(38|39|40|41|42)'")
ck "contract_expire 通知数" 5 "$NTF"
TODAY_ROWS=$($PSQL "SELECT count(*) FROM ec_reminder WHERE \"createdAt\"::date='2026-12-22'")
ck "createdAt=2026-12-22" 5 "$TODAY_ROWS"

echo ""
echo "== TC2-B-002 (contract_id,node) 防重（预期无重复行）=="
DUP=$($PSQL "SELECT count(*) FROM (SELECT contract_id,node FROM ec_reminder GROUP BY 1,2 HAVING count(*)>1) d")
ck "重复组数" 0 "$DUP"

echo ""
echo "== TC2-B-003 停发口径（voided 60477 / pending_sign 60478 无提醒）=="
V=$($PSQL "SELECT count(*) FROM ec_reminder WHERE contract_id IN (60477,60478)")
ck "对照合同 reminder 行数" 0 "$V"
WNTF=$($PSQL "SELECT count(*) FROM ec_notification WHERE type='contract_expire' AND (title LIKE '%0043%' OR title LIKE '%0044%')")
ck "对照合同到期通知数" 0 "$WNTF"

echo ""
echo "== R2-1 / R2-2 终局事实记录（不判 PASS/FAIL，供产品终局）=="
echo "R2-1 notified_at 落值情况：$($PSQL "SELECT coalesce(string_agg(DISTINCT CASE WHEN notified_at IS NULL THEN 'NULL' ELSE 'HAS_VALUE' END,','),'<无行>') FROM ec_reminder")"
echo "R2-2 -7 节点（60476）通知 title：$($PSQL "SELECT title FROM ec_notification WHERE type='contract_expire' AND title LIKE '%0042%' LIMIT 1")"

echo ""
echo "== 结果汇总 =="
echo "PASS=$PASS FAIL=$FAIL"
if [ "$FAIL" -gt 0 ]; then echo "存在 FAIL：按报告缺陷格式记录，勿清理数据（保留现场）"; exit 2; fi

echo ""
echo "== 全部通过 → B 组清理 =="
TK=$(curl -s -X POST "$API/auth/login" -H 'Content-Type: application/json' \
  -d '{"mobile":"super_admin","password":"123456"}' | python3 -c "import sys,json;print(json.load(sys.stdin)['data']['accessToken'])")
for ID in 60472 60473 60474 60475 60476; do
  curl -s -X POST "$API/econtract/contracts/$ID/void" -H "Authorization: Bearer $TK" \
    -H 'Content-Type: application/json' -d '{"reason":"B 组跨日验证完成清理","force":true}' | head -c 60; echo "（$ID）"
done
$PSQL "DELETE FROM ec_reminder WHERE contract_id IN (60472,60473,60474,60475,60476,60477,60478)" >/dev/null
$PSQL "DELETE FROM ec_notification WHERE type='contract_expire' AND title LIKE 'HT-ZL-20261218-00%'" >/dev/null
echo "清理完成：B 组 7 份合同处置、reminder/测试通知已清。请在第 2 轮报告 §5.2 标注闭环结果。"
