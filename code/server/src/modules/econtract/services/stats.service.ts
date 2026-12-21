import { Repository } from 'typeorm';
import { CurrentUserPayload } from '../../../common/decorators/current-user.decorator';

/**
 * 签署统计（BK-01 / 契约 C-10）：完成率/平均签署时长/拒签率，门店维度。
 * 口径：ec_sign_task 为事实表，每合同仅取最新批次（重签历史批次不计入）；
 * completed=已完成；declined=已拒签；avg=completed_at-sent_at 分钟均值。
 * 跨模块 sys_store 仅只读 JOIN；数据范围与列表 RBAC 同口径（位置参数防注入）。
 */
export async function buildSignStats(
  contractRepo: Repository<any>,
  user: CurrentUserPayload,
  query: { from?: string; to?: string; storeId?: number },
) {
  const from = query.from || new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
  const to = query.to || new Date().toISOString().slice(0, 10);
  const toExclusive = new Date(new Date(to).getTime() + 86400000).toISOString().slice(0, 10);

  const params: unknown[] = [from, toExclusive];
  let scopeClause = '';
  const scope = user?.dataScope || 'self';
  if (!(scope === 'company' || (user?.permissions || []).includes('*'))) {
    if (scope === 'store' && user?.storeIds?.length) {
      params.push(user.storeIds);
      scopeClause = `AND c.store_id = ANY($${params.length})`;
    } else if (scope === 'group' && user?.groupIds?.length) {
      params.push(user.groupIds);
      scopeClause = `AND c.group_id = ANY($${params.length})`;
    } else {
      params.push(user.employeeId);
      scopeClause = `AND c.owner_employee_id = $${params.length}`;
    }
  }
  let storeClause = '';
  if (query.storeId) {
    params.push(query.storeId);
    storeClause = `AND c.store_id = $${params.length}`;
  }

  const sql = `
    WITH latest AS (
      SELECT contract_id, MAX(batch_no) AS batch FROM ec_sign_task GROUP BY contract_id
    )
    SELECT c.store_id AS store_id, COALESCE(s.name, '未知门店') AS store_name,
      COUNT(t.id) AS task_count,
      COUNT(*) FILTER (WHERE t.status = 'completed') AS completed,
      COUNT(*) FILTER (WHERE t.status = 'declined') AS declined,
      AVG(EXTRACT(EPOCH FROM (t.completed_at - t.sent_at)) / 60)
        FILTER (WHERE t.status = 'completed') AS avg_minutes
    FROM ec_sign_task t
    JOIN latest l ON l.contract_id = t.contract_id AND l.batch = t.batch_no
    JOIN ec_contract c ON c.id = t.contract_id
    LEFT JOIN sys_store s ON s.id = c.store_id
    WHERE t.sent_at >= $1 AND t.sent_at < $2
      ${scopeClause}
      ${storeClause}
    GROUP BY c.store_id, s.name
    ORDER BY task_count DESC`;

  const raw = await contractRepo.query(sql, params);
  // TypeORM pg 驱动 raw query 返回 [rows, rowCount]，取首元素
  const rows: Array<{
    store_id: string;
    store_name: string;
    task_count: string;
    completed: string;
    declined: string;
    avg_minutes: string | null;
  }> = Array.isArray(raw) && Array.isArray(raw[0]) ? raw[0] : (raw as never);

  const pct = (a: number, b: number) => (b === 0 ? 0 : Math.round((a / b) * 1000) / 10);
  const byStore = rows.map((r) => {
    const total = Number(r.task_count);
    const completed = Number(r.completed);
    const declined = Number(r.declined);
    return {
      storeId: Number(r.store_id),
      storeName: r.store_name,
      taskCount: total,
      completed,
      declined,
      completedRate: pct(completed, total),
      avgSignMinutes: r.avg_minutes ? Math.round(Number(r.avg_minutes) * 10) / 10 : 0,
    };
  });
  const taskCount = byStore.reduce((s, x) => s + x.taskCount, 0);
  const completed = byStore.reduce((s, x) => s + x.completed, 0);
  const declined = byStore.reduce((s, x) => s + x.declined, 0);
  const weightedAvg =
    completed === 0
      ? 0
      : byStore.reduce((s, x) => s + x.avgSignMinutes * x.completed, 0) / completed;
  return {
    from,
    to,
    taskCount,
    completed,
    declined,
    completedRate: pct(completed, taskCount),
    declinedRate: pct(declined, taskCount),
    avgSignMinutes: Math.round(weightedAvg * 10) / 10,
    byStore,
  };
}
