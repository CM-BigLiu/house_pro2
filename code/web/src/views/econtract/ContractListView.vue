<template>
  <div class="page">
    <div class="page-header">
      <div>
        <h2>合同管理</h2>
        <p class="desc">从模板实例化合同（自动编号 HT-业务码-日期-流水），跟踪签署状态与到期提醒。</p>
      </div>
      <el-button v-permission="'econtract:contract:add'" type="primary" @click="openCreate">生成合同</el-button>
    </div>

    <el-card shadow="never">
      <div class="tabs">
        <el-radio-group v-model="statusTab" @change="load(1)">
          <el-radio-button value="">全部</el-radio-button>
          <el-radio-button value="draft">草稿</el-radio-button>
          <el-radio-button value="pending_sign">待签署</el-radio-button>
          <el-radio-button value="signing">签署中</el-radio-button>
          <el-radio-button value="effective">已生效</el-radio-button>
          <el-radio-button value="expiring">即将到期</el-radio-button>
          <el-radio-button value="expired">已到期</el-radio-button>
          <el-radio-button value="voided">已作废</el-radio-button>
        </el-radio-group>
      </div>
      <div class="filters">
        <el-input v-model="query.keyword" placeholder="编号/名称/客户" clearable style="width: 220px" @keyup.enter="load(1)" />
        <el-select v-model="query.bizType" placeholder="业务类型" clearable style="width: 130px" @change="load(1)">
          <el-option v-for="(label, value) in BIZ_TYPE_LABELS" :key="value" :label="label" :value="value" />
        </el-select>
        <el-button @click="load(1)">查询</el-button>
        <div class="stats">共 {{ total }} 份合同</div>
      </div>

      <el-table :data="list" v-loading="loading" border stripe max-height="560">
        <el-table-column prop="contractNo" label="合同编号" width="135" show-overflow-tooltip />
        <el-table-column prop="title" label="名称" min-width="120" show-overflow-tooltip />
        <el-table-column prop="partyBName" label="客户" width="75" show-overflow-tooltip />
        <el-table-column label="金额(元)" width="90" align="right">
          <template #default="{ row }">{{ row.amount || '-' }}</template>
        </el-table-column>
        <el-table-column label="租期" width="145">
          <template #default="{ row }">{{ leaseRangeText(row.startDate, row.endDate) }}</template>
        </el-table-column>
        <el-table-column label="状态" width="105">
          <template #default="{ row }">
            <el-tag :type="STATUS_TAG_TYPES[row.status] || 'info'">{{ STATUS_LABELS[row.status] || row.status }}</el-tag>
            <div v-if="row.daysToDue !== null" class="due-days" :style="dueStyle(row.daysToDue)">
              {{ row.daysToDue > 0 ? `剩 ${row.daysToDue} 天` : '已到期' }}
            </div>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="120" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" @click="openDetail(row)">详情</el-button>
            <el-dropdown trigger="click" class="more-actions" @command="(cmd: string) => handleMore(cmd, row)">
              <el-button link type="primary">更多 ▾</el-button>
              <template #dropdown>
                <el-dropdown-menu>
                  <el-dropdown-item v-if="row.status === 'draft'" command="submit" v-permission="'econtract:contract:submit'">提交</el-dropdown-item>
                  <el-dropdown-item v-if="row.status === 'pending_sign'" command="start-sign" v-permission="'econtract:sign:create'">发起签署</el-dropdown-item>
                  <el-dropdown-item v-if="row.status === 'effective'" command="verify" v-permission="'econtract:sign:verify'">验签</el-dropdown-item>
                  <el-dropdown-item v-if="['effective','expiring','expired'].includes(row.status)" command="renew" v-permission="'econtract:contract:change'">续签</el-dropdown-item>
                  <el-dropdown-item v-if="row.status === 'effective'" command="change" v-permission="'econtract:contract:change'">发起变更</el-dropdown-item>
                  <el-dropdown-item v-if="row.status === 'effective'" command="terminate" v-permission="'econtract:contract:change'">提前解除</el-dropdown-item>
                  <el-dropdown-item v-if="row.status === 'changing'" command="cancel-change" v-permission="'econtract:contract:change'">撤销变更</el-dropdown-item>
                  <el-dropdown-item v-if="['draft','pending_sign'].includes(row.status)" command="void" v-permission="'econtract:contract:void'">作废</el-dropdown-item>
                </el-dropdown-menu>
              </template>
            </el-dropdown>
          </template>
        </el-table-column>
      </el-table>

      <el-pagination
        class="pager" layout="total, prev, pager, next, sizes" :total="total"
        :current-page="query.page" :page-size="query.pageSize" :page-sizes="[20, 50, 100]"
        @current-change="load" @size-change="(s: number) => { query.pageSize = s; load(1); }"
      />
    </el-card>

    <!-- 生成合同向导 -->
    <el-dialog v-model="createVisible" title="生成合同（从模板实例化）" width="560px">
      <el-steps :active="step" simple style="margin-bottom: 16px">
        <el-step title="选模板" /><el-step title="客户信息" />
      </el-steps>
      <template v-if="step === 0">
        <el-table :data="publishedTemplates" highlight-current-row @current-change="pickTemplate" max-height="320">
          <el-table-column prop="code" label="编号" width="120" />
          <el-table-column prop="name" label="名称" />
          <el-table-column label="业务" width="80">
            <template #default="{ row }">{{ BIZ_TYPE_LABELS[row.bizType] || row.bizType }}</template>
          </el-table-column>
        </el-table>
      </template>
      <template v-else>
        <el-descriptions :column="1" border size="small" style="margin-bottom: 12px">
          <el-descriptions-item label="模板">{{ picked?.name }}（{{ picked?.code }}）</el-descriptions-item>
        </el-descriptions>
        <el-form label-width="90px">
          <el-form-item label="关联房间">
            <el-select
              v-model="form.roomId"
              filterable
              remote
              clearable
              reserve-keyword
              :remote-method="searchRooms"
              :loading="roomLoading"
              placeholder="搜索房源地址 / 房间号，选中自动带入"
              style="width: 100%"
              @change="onPickRoom"
            >
              <el-option
                v-for="r in roomOptions"
                :key="r.roomId"
                :label="roomOptionLabel(r)"
                :value="r.roomId"
              />
            </el-select>
          </el-form-item>
          <el-form-item label="客户库">
            <el-select
              v-model="form.customerId"
              filterable
              remote
              clearable
              reserve-keyword
              :remote-method="searchCustomers"
              :loading="customerLoading"
              placeholder="搜索客户姓名 / 手机号（可选，用于身份补全）"
              style="width: 100%"
              @change="onPickCustomer"
            >
              <el-option v-for="c in customerOptions" :key="c.id" :label="`${c.name} ${c.mobile}`" :value="c.id" />
            </el-select>
          </el-form-item>
          <el-alert
            v-if="blockedContracts.length"
            type="error"
            :closable="false"
            show-icon
            style="margin-bottom: 12px"
          >
            <template #title>
              该房间已有合同 {{ blockedContracts[0].contractNo }}（{{ STATUS_LABELS[blockedContracts[0].status] || blockedContracts[0].status }}），请走续签/变更/作废
              <el-button link type="primary" @click="locateConflict(blockedContracts[0].contractNo)">查看冲突合同</el-button>
            </template>
          </el-alert>
          <el-alert
            v-if="draftContracts.length"
            type="warning"
            :closable="false"
            show-icon
            style="margin-bottom: 8px"
            :title="`该房间存在草稿合同 ${draftContracts[0].contractNo}，可继续起草（活跃合同才阻断）`"
          />
          <el-alert
            v-if="prefill && !prefill.rentalSet?.landlordName"
            type="info"
            :closable="false"
            show-icon
            style="margin-bottom: 8px"
            title="该房源未维护房东信息，合同甲方栏将留空；请到 房屋管理 → 房源编辑 补充房东姓名/电话/证件"
          />
          <el-alert
            v-if="prefill?.propertyActiveContracts?.length"
            type="info"
            :closable="false"
            show-icon
            style="margin-bottom: 8px"
            :title="`该房源存在整租合同 ${prefill.propertyActiveContracts[0].contractNo}，分间出租不受影响`"
          />
          <el-alert
            v-for="c in prefill?.conflicts || []"
            :key="c.field"
            type="warning"
            :closable="false"
            show-icon
            style="margin-bottom: 8px"
            :title="c.message"
          />
          <el-alert
            v-if="missingCustomerFields.length"
            type="warning"
            :closable="false"
            show-icon
            style="margin-bottom: 8px"
            :title="`客户信息不全，生成合同前请补充：${missingCustomerFields.join('、')}`"
          />
          <el-form-item label="客户姓名" required><el-input v-model="form.customerName" maxlength="100" placeholder="请输入客户姓名" @input="dirty.customerName = true" /></el-form-item>
          <el-form-item label="手机号" required><el-input v-model="form.customerPhone" maxlength="11" placeholder="11 位手机号" @input="dirty.customerPhone = true" /></el-form-item>
          <el-form-item label="证件号码" required>
            <el-input v-model="form.idNo" maxlength="18" placeholder="18 位身份证号（用于合同填空）" @input="dirty.idNo = true" />
          </el-form-item>
          <el-form-item label="月租金"><el-input v-model="form.amount" placeholder="如 3500.00" @input="dirty.amount = true" /></el-form-item>
          <el-form-item label="押金"><el-input v-model="form.deposit" @input="dirty.deposit = true" /></el-form-item>
          <el-form-item label="租期">
            <el-date-picker v-model="range" type="daterange" value-format="YYYY-MM-DD" start-placeholder="开始" end-placeholder="结束" @change="dirty.range = true" />
          </el-form-item>
          <el-form-item v-if="prefill?.canSaveCustomer && !prefill?.customer" label="客户库">
            <el-checkbox v-model="form.saveCustomer">同时保存到客户库</el-checkbox>
          </el-form-item>
          <el-form-item v-if="prefill" label="数据来源">
            <span class="prefill-source">
              姓名：{{ sourceLabel('customerName', prefill.sources.customerName) }} ·
              手机：{{ sourceLabel('customerPhone', prefill.sources.customerPhone) }} ·
              月租：{{ sourceLabel('amount', prefill.sources.amount) }} ·
              押金：{{ sourceLabel('deposit', prefill.sources.deposit) }} ·
              租期：{{ sourceLabel('range', prefill.sources.startDate) }}
            </span>
          </el-form-item>
        </el-form>
      </template>
      <template #footer>
        <el-button v-if="step === 1" @click="step = 0">上一步</el-button>
        <el-button v-if="step === 1" type="primary" :loading="creating" :disabled="blockedContracts.length > 0" @click="create">生成（草稿）</el-button>
      </template>
    </el-dialog>

    <!-- 详情抽屉 -->
    <el-drawer v-model="detailVisible" :title="detail?.contractNo || '合同详情'" size="46%">
      <template v-if="detail">
        <el-descriptions :column="2" border size="small">
          <el-descriptions-item label="名称" :span="2">{{ detail.title }}</el-descriptions-item>
          <el-descriptions-item label="状态">
            <el-tag :type="STATUS_TAG_TYPES[detail.status]">{{ STATUS_LABELS[detail.status] }}</el-tag>
          </el-descriptions-item>
          <el-descriptions-item label="客户">{{ detail.partyBName }}</el-descriptions-item>
          <el-descriptions-item label="金额">{{ detail.amount ? `${detail.amount} 元` : '未约定' }}</el-descriptions-item>
          <el-descriptions-item label="押金">{{ detail.deposit ? `${detail.deposit} 元` : '未约定' }}</el-descriptions-item>
          <el-descriptions-item label="租期" :span="2">{{ leaseRangeText(detail.startDate, detail.endDate) }}</el-descriptions-item>
          <el-descriptions-item v-if="detail.parentContractNo" label="原合同">{{ detail.parentContractNo }}</el-descriptions-item>
        </el-descriptions>

        <h4>参与方</h4>
        <el-table :data="detail.parties" size="small" border>
          <el-table-column label="槽位" width="120">
          <template #default="{ row }">{{ partySlotLabel(row.partyKey) }}</template>
        </el-table-column>
          <el-table-column prop="partyName" label="姓名" />
          <el-table-column prop="phone" label="手机号" width="130" />
          <el-table-column label="签署状态" width="90">
          <template #default="{ row }">{{ PARTY_STATUS_LABELS[row.signStatus] || row.signStatus }}</template>
        </el-table-column>
        </el-table>

        <h4>关联协议（{{ relations.length }}）</h4>
        <el-table v-if="relations.length" :data="relations" size="small" border>
          <el-table-column label="类型" width="100">
            <template #default="{ row }">
              <el-tag size="small" :type="RELATION_TYPE_TAG[row.relationType] || 'info'">
                {{ RELATION_TYPE_LABELS[row.relationType] || row.relationType }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column prop="relatedNo" label="协议编号" min-width="170" />
          <el-table-column label="状态" width="90">
            <template #default="{ row }">
              <el-tag v-if="row.relatedStatus" size="small" :type="STATUS_TAG_TYPES[row.relatedStatus] || 'info'">
                {{ STATUS_LABELS[row.relatedStatus] || row.relatedStatus }}
              </el-tag>
              <span v-else>-</span>
            </template>
          </el-table-column>
          <el-table-column label="建立时间" width="170">
            <template #default="{ row }">{{ formatDate(row.createdAt, true) }}</template>
          </el-table-column>
        </el-table>
        <p v-else class="desc">暂无变更/解除/续签关联协议</p>

        <h4>合同文件</h4>
        <el-button size="small" @click="previewPdf">预览 PDF（水印）</el-button>
        <el-button size="small" @click="downloadPdf">下载</el-button>

        <h4>操作记录（{{ events.length }}）</h4>
        <el-timeline>
          <el-timeline-item v-for="e in events" :key="e.id" :timestamp="formatDate(e.createdAt, true)">
            {{ actionLabel(e.action) }} — {{ e.operatorName }}
          </el-timeline-item>
        </el-timeline>
      </template>
    </el-drawer>

    <el-dialog v-model="verifyVisible" title="合同验签结果" width="640px">
      <div v-loading="verifyLoading">
        <el-descriptions :column="2" border size="small">
          <el-descriptions-item label="合同编号">{{ verifyData?.contractNo || '-' }}</el-descriptions-item>
          <el-descriptions-item label="验签时间">{{ formatDate(verifyData?.at, true) }}</el-descriptions-item>
          <el-descriptions-item label="验签结论" :span="2">
            <el-tag v-if="verifyData?.result === 'pass'" type="success">通过</el-tag>
            <el-tag v-else-if="verifyData?.result === 'fail'" type="danger">失败</el-tag>
            <el-tag v-else-if="verifyData?.result === 'error'" type="danger">校验异常</el-tag>
            <el-tag v-else type="info">校验中</el-tag>
            <span v-if="verifyData?.result === 'fail'" class="desc" style="margin-left: 8px">
              存在不一致项，请勿使用该文件，并联系合同管理员复核
            </span>
          </el-descriptions-item>
        </el-descriptions>
        <el-table v-if="verifyData?.checks?.length" :data="verifyData.checks" size="small" border style="margin-top: 12px" max-height="320">
          <el-table-column label="校验项" min-width="200" show-overflow-tooltip>
            <template #default="{ row }">{{ row.name }}</template>
          </el-table-column>
          <el-table-column label="结果" width="90" align="center">
            <template #default="{ row }">
              <el-tag size="small" :type="row.pass ? 'success' : 'danger'">{{ row.pass ? '通过' : '失败' }}</el-tag>
            </template>
          </el-table-column>
          <el-table-column label="期望值" min-width="160" show-overflow-tooltip>
            <template #default="{ row }">{{ row.expected || '-' }}</template>
          </el-table-column>
          <el-table-column label="实际值" min-width="160" show-overflow-tooltip>
            <template #default="{ row }">{{ row.actual || '-' }}</template>
          </el-table-column>
        </el-table>
        <p v-else class="desc" style="margin-top: 12px">{{ verifyLoading ? '正在校验…' : '暂无校验数据' }}</p>
      </div>
      <template #footer>
        <el-button @click="verifyVisible = false">关闭</el-button>
        <el-button type="primary" :loading="verifyLoading" :disabled="!verifyTarget" @click="verifyTarget && verify(verifyTarget)">重新验签</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="renewVisible" title="续签" width="520px">
      <p class="desc">
        按原合同「{{ renewTarget?.contractNo }}」续签（原租期 {{ leaseRangeText(renewTarget?.startDate, renewTarget?.endDate) }}），
        新租期须晚于原租期结束日。
      </p>
      <el-date-picker
        v-model="renewRange"
        type="daterange"
        value-format="YYYY-MM-DD"
        start-placeholder="新租期开始"
        end-placeholder="新租期结束"
        style="width: 100%"
      />
      <template #footer>
        <el-button @click="renewVisible = false">取消</el-button>
        <el-button type="primary" :loading="renewSubmitting" @click="confirmRenew">生成续签合同</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="previewVisible" :title="`合同预览（水印）${detail ? ' — ' + detail.contractNo : ''}`" width="82%" top="4vh" @closed="onPreviewClosed">
      <div class="pdf-preview">
        <iframe v-if="previewUrl" :src="previewUrl" title="合同预览" />
      </div>
      <p class="preview-tip">若预览区空白，请点击「下载 PDF」查看（部分浏览器需启用内置 PDF 阅读器）。</p>
      <template #footer>
        <el-button @click="previewVisible = false">关闭</el-button>
        <el-button type="primary" @click="downloadPdf">下载 PDF</el-button>
      </template>
    </el-dialog>
    <!-- 发起签署：选择模式后生成二维码 -->
    <el-dialog v-model="signVisible" title="发起签署" width="640px">
      <el-form label-width="90px" v-if="!signResult">
        <el-form-item label="签署模式">
          <el-radio-group v-model="signForm.signMode">
            <el-radio value="sequential">顺序签署（我方 → 房东 → 租客）</el-radio>
            <el-radio value="parallel">并行签署</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="有效期">
          <el-select v-model="signForm.expireDays" style="width: 200px">
            <el-option label="7 天" :value="7" /><el-option label="3 天" :value="3" />
            <el-option label="15 天" :value="15" /><el-option label="30 天" :value="30" />
          </el-select>
        </el-form-item>
      </el-form>
      <template v-else>
        <el-alert type="success" :closable="false" :title="`任务 ${signResult.taskNo} 已发起`"
          :description="signResult.signMode === 'sequential' ? '顺序签署：当前轮到的一方扫码即可签署，其余方扫码会提示未轮到。' : '并行签署：所有参与方可同时扫码签署。'" />
        <div class="qr-grid">
          <div v-for="p in signResult.parties" :key="p.partyId" class="qr-card">
            <img :src="p.qr.dataUrl" alt="签署二维码" />
            <div class="qr-card-name">{{ partySlotLabel(p.partyKey) }}</div>
            <div class="qr-card-name">{{ p.partyName }}</div>
            <div class="qr-card-status">{{ PARTY_STATUS_LABELS[p.signStatus] || p.signStatus }}</div>
          </div>
        </div>
        <p class="sign-tip">客户到店连接门店 WiFi 扫码签署；二维码默认 15 分钟有效，过期可在「签署中心」按参与方刷新。</p>
      </template>
      <template #footer>
        <el-button v-if="!signResult" @click="signVisible = false">取消</el-button>
        <el-button v-if="!signResult" type="primary" :loading="signCreating" @click="doStartSign">发起并生成二维码</el-button>
        <el-button v-else @click="signVisible = false">完成</el-button>
      </template>
    </el-dialog>

    <!-- 发起变更：选补充协议模板 + 新要素 -->
    <el-dialog v-model="changeVisible" title="发起变更（生成补充协议）" width="560px">
      <el-alert v-if="!supplementTemplates.length && !templatesLoading" type="warning" :closable="false" show-icon
        style="margin-bottom: 12px">
        <template #title>
          暂无已发布的补充协议模板，请先在「合同模板」创建并发布
          <el-button link type="primary" @click="router.push('/econtract/template')">去模板管理</el-button>
        </template>
      </el-alert>
      <el-form label-width="90px">
        <el-form-item label="协议模板" required>
          <el-select v-model="changeForm.templateId" placeholder="选择已发布的补充协议模板"
            :disabled="!supplementTemplates.length" :loading="templatesLoading" style="width: 100%">
            <el-option v-for="t in supplementTemplates" :key="t.id" :label="`${t.code} ${t.name}`" :value="t.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="变更原因" required>
          <el-input v-model="changeForm.reason" type="textarea" :rows="3" maxlength="200" show-word-limit
            placeholder="如：租金由 3500 元调整为 3800 元" />
        </el-form-item>
        <el-form-item label="新月租金">
          <el-input v-model="changeForm.amount" placeholder="如 3800.00（留空沿用原值）" />
        </el-form-item>
        <el-form-item label="新押金">
          <el-input v-model="changeForm.deposit" placeholder="留空沿用原值" />
        </el-form-item>
        <el-form-item label="新租期">
          <el-date-picker v-model="changeForm.startDate" value-format="YYYY-MM-DD" placeholder="开始日期" style="width: 160px" />
          <span style="margin: 0 6px">~</span>
          <el-date-picker v-model="changeForm.endDate" value-format="YYYY-MM-DD" placeholder="结束日期" style="width: 160px" />
        </el-form-item>
        <el-form-item label="支付方式">
          <el-input v-model="changeForm.paymentMethod" maxlength="50" placeholder="留空沿用原值" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="changeVisible = false">取消</el-button>
        <el-button type="primary" :loading="changeSubmitting" :disabled="!changeValid" @click="doChange">生成变更协议</el-button>
      </template>
    </el-dialog>

    <!-- 提前解除：选补充协议模板 + 解除要素 -->
    <el-dialog v-model="terminateVisible" title="提前解除（生成解除协议）" width="520px">
      <el-alert v-if="!supplementTemplates.length && !templatesLoading" type="warning" :closable="false" show-icon
        style="margin-bottom: 12px">
        <template #title>
          暂无已发布的补充协议模板，请先在「合同模板」创建并发布
          <el-button link type="primary" @click="router.push('/econtract/template')">去模板管理</el-button>
        </template>
      </el-alert>
      <el-form label-width="90px">
        <el-form-item label="协议模板" required>
          <el-select v-model="terminateForm.templateId" placeholder="选择已发布的补充协议模板"
            :disabled="!supplementTemplates.length" :loading="templatesLoading" style="width: 100%">
            <el-option v-for="t in supplementTemplates" :key="t.id" :label="`${t.code} ${t.name}`" :value="t.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="解除日期" required>
          <el-date-picker v-model="terminateForm.terminateDate" value-format="YYYY-MM-DD" placeholder="选择解除生效日期" style="width: 200px" />
        </el-form-item>
        <el-form-item label="解除原因" required>
          <el-input v-model="terminateForm.reason" type="textarea" :rows="3" maxlength="200" show-word-limit placeholder="请填写解除原因" />
        </el-form-item>
        <el-form-item label="结算金额" required>
          <el-input v-model="terminateForm.settleAmount" placeholder="如 5600.00（元）" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="terminateVisible = false">取消</el-button>
        <el-button type="danger" :loading="terminateSubmitting" :disabled="!terminateValid" @click="doTerminate">生成解除协议</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { formatDate } from '@/utils/format';
import {
  BIZ_TYPE_LABELS,
  PARTY_STATUS_LABELS,
  RELATION_TYPE_LABELS,
  RELATION_TYPE_TAG,
  STATUS_LABELS,
  STATUS_TAG_TYPES,
  cancelContractRelation,
  changeContract,
  createContract,
  createSignTask,
  fetchContractPdfBuffer,
  getContract,
  getContractEvents,
  getContractPrefill,
  getContractRelations,
  getContracts,
  getTemplates,
  searchEcontractCustomers,
  searchEcontractRooms,
  partySlotLabel,
  renewContract,
  submitContract,
  terminateContract,
  verifyContract,
  voidContract,
  type ContractDetail,
  type ContractListItem,
  type ContractPrefill,
  type ContractRelation,
  type CreateSignTaskParty,
  type TemplateListItem,
} from '@/api/econtract';

const router = useRouter();
const loading = ref(false);
const list = ref<ContractListItem[]>([]);
const total = ref(0);
const statusTab = ref('');
const query = reactive({ page: 1, pageSize: 20, keyword: '', bizType: '' });

const createVisible = ref(false);
const creating = ref(false);
const step = ref(0);
const publishedTemplates = ref<TemplateListItem[]>([]);
const picked = ref<TemplateListItem | null>(null);
const form = reactive({
  customerName: '',
  customerPhone: '',
  idNo: '',
  amount: '',
  deposit: '',
  roomId: undefined as number | undefined,
  propertyId: undefined as number | undefined,
  dealId: undefined as number | undefined,
  customerId: undefined as number | undefined,
  saveCustomer: true,
});
const prefill = ref<ContractPrefill | null>(null);
const roomOptions = ref<Array<{ roomId: number; setId: number; roomNo: string; address: string; status: string; rentPrice?: number; depositAmount?: number; tenantName?: string }>>([]);
const customerOptions = ref<Array<{ id: number; name: string; mobile: string }>>([]);
const roomLoading = ref(false);
const customerLoading = ref(false);
const activeContracts = computed(() => prefill.value?.activeContracts || []);
const blockedContracts = computed(() => activeContracts.value.filter((c) => !c.isDraft));
const draftContracts = computed(() => activeContracts.value.filter((c) => c.isDraft));
const dirty = reactive<Record<string, boolean>>({});
const missingCustomerFields = computed(() => {
  const miss: string[] = [];
  if (!form.customerName.trim()) miss.push('客户姓名');
  if (!form.customerPhone.trim()) miss.push('手机号');
  if (!form.idNo.trim()) miss.push('证件号码');
  return miss;
});
function sourceLabel(field: string, source?: string) {
  if (dirty[field]) return '手动（已修改）';
  if (!source || source === 'manual') return '手动';
  return source;
}
function resetDirty() {
  for (const key of Object.keys(dirty)) delete dirty[key];
}
function handleMore(cmd: string, row: ContractListItem) {
  const actions: Record<string, (r: ContractListItem) => void> = {
    submit,
    'start-sign': startSign,
    verify,
    renew,
    change: openChange,
    terminate: openTerminate,
    'cancel-change': cancelChange,
    void: voidIt,
  };
  actions[cmd]?.(row);
}

function locateConflict(contractNo: string) {
  createVisible.value = false;
  query.keyword = contractNo;
  load(1);
}
const ACTION_LABELS: Record<string, string> = {
  create: '创建合同',
  'save-parties': '保存参与方',
  submit: '提交签署',
  approve: '审批通过',
  effective: '合同生效',
  renew: '续签',
  void: '作废合同',
  voided: '合同已作废',
  update: '更新合同',
  archive: '归档',
  archived: '已归档',
  pending: '待处理',
  paper: '纸质签署',
  'paper-sign-submit': '纸质签署提交',
  'paper-sign-complete': '纸质签署完成',
  'sign-start': '发起签署',
  'sign-complete': '签署完成',
  'sign-decline': '签署拒签',
  'change-start': '发起变更',
  'change-effective': '变更生效',
  'terminate': '提前解除',
};

function actionLabel(action?: string) {
  return (action && ACTION_LABELS[action]) || action || '-';
}

function leaseRangeText(start?: string | null, end?: string | null) {
  if (!start && !end) return '未约定';
  if (start && end) return `${start} ~ ${end}`;
  return start ? `自 ${start} 起` : `至 ${end} 止`;
}

const ROOM_STATUS_LABELS: Record<string, string> = { rented: '已租', vacant: '空置', reserved: '已预订', renovating: '装修中' };
function roomOptionLabel(r: { address: string; roomNo: string; status: string; tenantName?: string }) {
  const who = r.tenantName || ROOM_STATUS_LABELS[r.status] || r.status;
  return `${r.address} ${r.roomNo}（${who}）`;
}
const range = ref<[string, string] | null>(null);

const detailVisible = ref(false);
const detail = ref<ContractDetail | null>(null);
const events = ref<Array<{ id: number; action: string; operatorName: string; createdAt: string }>>([]);
const relations = ref<ContractRelation[]>([]);

function dueStyle(days: number) {
  if (days <= 7) return { color: '#f56c6c', fontWeight: 600 };
  if (days <= 60) return { color: '#e6a23c' };
  return {};
}

async function load(page = query.page) {
  query.page = page;
  loading.value = true;
  try {
    const res: any = await getContracts({
      page: query.page, pageSize: query.pageSize,
      keyword: query.keyword || undefined,
      bizType: query.bizType || undefined,
      status: statusTab.value || undefined,
    });
    list.value = res.list;
    total.value = res.total;
  } finally { loading.value = false; }
}

async function openCreate() {
  step.value = 0;
  picked.value = null;
  form.customerName = ''; form.customerPhone = ''; form.idNo = ''; form.amount = ''; form.deposit = '';
  form.roomId = undefined; form.propertyId = undefined; form.dealId = undefined;
  form.customerId = undefined; form.saveCustomer = true;
  prefill.value = null; roomOptions.value = []; customerOptions.value = []; resetDirty();
  range.value = null;
  const res: any = await getTemplates({ pageSize: 100, status: 'published' });
  publishedTemplates.value = res.list;
  createVisible.value = true;
}

function pickTemplate(row: TemplateListItem | null) {
  if (row) { picked.value = row; step.value = 1; }
}

async function searchRooms(keyword: string) {
  roomLoading.value = true;
  try {
    const res = await searchEcontractRooms(keyword);
    roomOptions.value = res.list;
  } finally { roomLoading.value = false; }
}

async function searchCustomers(keyword: string) {
  if (!keyword) { customerOptions.value = []; return; }
  customerLoading.value = true;
  try {
    const res = await searchEcontractCustomers(keyword);
    customerOptions.value = res.list;
  } finally { customerLoading.value = false; }
}

function applyPrefill(pf: ContractPrefill) {
  if (!dirty.customerName) form.customerName = pf.suggested.customerName || '';
  if (!dirty.customerPhone) form.customerPhone = pf.suggested.customerPhone || '';
  if (!dirty.idNo) form.idNo = pf.suggested.idNo || '';
  if (!dirty.amount) form.amount = pf.suggested.amount ?? '';
  if (!dirty.deposit) form.deposit = pf.suggested.deposit ?? '';
  if (!dirty.range) {
    range.value = pf.suggested.startDate && pf.suggested.endDate
      ? [pf.suggested.startDate, pf.suggested.endDate]
      : null;
  }
  form.saveCustomer = Boolean(pf.canSaveCustomer && !pf.customer?.id);
}

async function onPickRoom(roomId?: number) {
  prefill.value = null;
  form.propertyId = undefined; form.dealId = undefined; form.customerId = undefined;
  if (!roomId) return;
  const pf = await getContractPrefill(roomId);
  prefill.value = pf;
  form.propertyId = pf.suggested.propertyId ?? undefined;
  form.dealId = pf.suggested.dealId ?? undefined;
  form.customerId = pf.suggested.customerId ?? undefined;
  if (pf.customer && !customerOptions.value.some((c) => c.id === pf.customer!.id)) {
    customerOptions.value = [{ id: pf.customer.id, name: pf.customer.name, mobile: pf.customer.mobile }, ...customerOptions.value];
  }
  applyPrefill(pf);
}

function onPickCustomer(customerId?: number) {
  const hit = customerOptions.value.find((c) => c.id === customerId);
  if (!hit) return;
  form.customerId = hit.id;
  form.customerName = hit.name;
  form.customerPhone = hit.mobile;
}

async function create() {
  if (blockedContracts.value.length) {
    return ElMessage.error(`该房间已有活跃合同 ${blockedContracts.value[0].contractNo}，请走续签或变更`);
  }
  if (!form.customerName.trim()) return ElMessage.warning('请输入客户姓名');
  if (!/^\d{11}$/.test(form.customerPhone)) return ElMessage.warning('请输入 11 位手机号');
  if (!form.idNo.trim()) return ElMessage.warning('客户信息不全，请补充证件号码后再生成合同');
  if (!/^\d{17}[\dXx]$/.test(form.idNo.trim())) return ElMessage.warning('请输入 18 位身份证号');
  creating.value = true;
  try {
    const res: any = await createContract({
      templateId: picked.value!.id,
      customerName: form.customerName.trim(),
      customerPhone: form.customerPhone,
      idNo: form.idNo.trim(),
      propertyId: form.propertyId,
      roomId: form.roomId,
      dealId: form.dealId,
      customerId: form.customerId,
      saveCustomer: form.saveCustomer || undefined,
      amount: form.amount || undefined,
      deposit: form.deposit || undefined,
      startDate: range.value?.[0],
      endDate: range.value?.[1],
    });
    ElMessage.success(`已生成合同 ${res.contractNo}（草稿），请补齐参与方后提交`);
    createVisible.value = false;
    await load(1);
  } catch { /* 拦截器已提示 */ } finally { creating.value = false; }
}

async function submit(row: ContractListItem) {
  await ElMessageBox.confirm(`提交合同 ${row.contractNo}？提交后需补齐的参与方信息将进入签署流程。`, '提交确认', { type: 'warning' }).catch(() => null as never);
  await submitContract(row.id);
  ElMessage.success('已提交（待签署）');
  await load();
}

async function voidIt(row: ContractListItem) {
  const { value } = await ElMessageBox.prompt('作废后不可恢复，请填写原因：', `作废 ${row.contractNo}`, {
    inputValidator: (v: string) => (v && v.trim() ? true : '必填'),
  }).catch(() => ({ value: '' }) as never) as { value: string };
  if (!value) return;
  await voidContract(row.id, value.trim());
  ElMessage.success('已作废');
  await load();
}

const renewVisible = ref(false);
const renewTarget = ref<ContractListItem | null>(null);
const renewRange = ref<[string, string] | null>(null);
const renewSubmitting = ref(false);

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00`);
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function renew(row: ContractListItem) {
  renewTarget.value = row;
  const today = todayStr();
  let start = today;
  if (row.endDate) {
    const next = addDays(row.endDate, 1);
    start = next > today ? next : today;
  }
  let lengthDays = 365;
  if (row.startDate && row.endDate) {
    const span = Math.round((Date.parse(row.endDate) - Date.parse(row.startDate)) / 86400000) + 1;
    if (span > 0) lengthDays = span;
  }
  renewRange.value = [start, addDays(start, lengthDays - 1)];
  renewVisible.value = true;
}

async function confirmRenew() {
  const target = renewTarget.value;
  if (!target) return;
  const [startDate, endDate] = renewRange.value || [];
  if (!startDate || !endDate) return ElMessage.warning('请选择新租期起止日期');
  if (startDate >= endDate) return ElMessage.warning('结束日期必须晚于开始日期');
  const now = new Date();
  const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  if (startDate < todayStr) return ElMessage.warning('新租期开始日期不能早于今天');
  if (target.endDate && startDate <= target.endDate) return ElMessage.warning(`新租期开始日期须晚于原合同结束日期（${target.endDate}）`);
  if (Date.parse(endDate) - Date.parse(startDate) > 365 * 20 * 86400000) return ElMessage.warning('单份租赁合同租期不得超过 20 年');
  renewSubmitting.value = true;
  try {
    const res: any = await renewContract(target.id, { startDate, endDate });
    ElMessage.success(`续签合同已生成：${res.contractNo}`);
    renewVisible.value = false;
    await load(1);
  } finally {
    renewSubmitting.value = false;
  }
}

async function openDetail(row: ContractListItem) {
  detail.value = null;
  events.value = [];
  relations.value = [];
  detailVisible.value = true;
  const [res, ev, rel]: any[] = await Promise.all([
    getContract(row.id),
    getContractEvents(row.id),
    getContractRelations(row.id),
  ]);
  detail.value = res as ContractDetail;
  events.value = ev.list;
  relations.value = rel.list;
}

const previewVisible = ref(false);
const previewUrl = ref('');

function revokePreview() {
  if (previewUrl.value) URL.revokeObjectURL(previewUrl.value);
  previewUrl.value = '';
}

async function previewPdf() {
  if (!detail.value) return;
  try {
    const buf = await fetchContractPdfBuffer(detail.value.id);
    revokePreview();
    previewUrl.value = URL.createObjectURL(new Blob([buf], { type: 'application/pdf' }));
    previewVisible.value = true;
  } catch {
    ElMessage.error('合同预览加载失败，请稍后重试或直接下载');
  }
}

function onPreviewClosed() {
  revokePreview();
}

async function downloadPdf() {
  if (!detail.value) return;
  const buf = await fetchContractPdfBuffer(detail.value.id, '', 0);
  const blob = new Blob([buf], { type: 'application/pdf' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${detail.value.contractNo}.pdf`;
  a.click();
}

// 发起签署（域 B）
const signVisible = ref(false);
const signCreating = ref(false);
const signForm = reactive({ signMode: 'sequential', expireDays: 7 });
const signResult = ref<{ taskNo: string; signMode: string; parties: CreateSignTaskParty[] } | null>(null);
let signTarget: ContractListItem | null = null;

async function startSign(row: ContractListItem) {
  signTarget = row;
  signResult.value = null;
  signForm.signMode = 'sequential';
  signForm.expireDays = 7;
  signVisible.value = true;
}

async function doStartSign() {
  if (!signTarget) return;
  signCreating.value = true;
  try {
    const res: any = await createSignTask(signTarget.id, { ...signForm });
    signResult.value = res;
    await load();
  } catch { /* 拦截器已提示 */ } finally {
    signCreating.value = false;
  }
}

const verifyVisible = ref(false);
const verifyLoading = ref(false);
const verifyTarget = ref<ContractListItem | null>(null);
const verifyData = ref<{
  contractNo: string;
  result: string;
  at: string;
  checks: Array<{ name: string; pass: boolean; expected?: string; actual?: string }>;
} | null>(null);

async function verify(row: ContractListItem) {
  verifyTarget.value = row;
  verifyLoading.value = true;
  verifyVisible.value = true;
  verifyData.value = { contractNo: row.contractNo, result: 'running', at: new Date().toISOString(), checks: [] };
  try {
    const res: any = await verifyContract(row.id);
    verifyData.value = {
      contractNo: row.contractNo,
      result: res.result,
      at: new Date().toISOString(),
      checks: res.checks || [],
    };
    await load();
  } catch {
    verifyData.value = { contractNo: row.contractNo, result: 'error', at: new Date().toISOString(), checks: [] };
  } finally {
    verifyLoading.value = false;
  }
}

// ===== 二期：发起变更 / 提前解除 / 撤销变更（契约 C-09）=====
const changeVisible = ref(false);
const changeSubmitting = ref(false);
const terminateVisible = ref(false);
const terminateSubmitting = ref(false);
const templatesLoading = ref(false);
const supplementTemplates = ref<TemplateListItem[]>([]);
const changeForm = reactive({
  templateId: undefined as number | undefined,
  reason: '',
  amount: '',
  deposit: '',
  startDate: '',
  endDate: '',
  paymentMethod: '',
});
const terminateForm = reactive({
  templateId: undefined as number | undefined,
  terminateDate: '',
  reason: '',
  settleAmount: '',
});
let changeTarget: ContractListItem | null = null;

/** 金额格式：非负数字符串，最多两位小数（与后端 DTO Matches 口径一致） */
const AMOUNT_RE = /^\d+(\.\d{1,2})?$/;

const changeValid = computed(() =>
  !!changeForm.templateId
  && !!changeForm.reason.trim()
  && (!changeForm.amount || AMOUNT_RE.test(changeForm.amount))
  && (!changeForm.deposit || AMOUNT_RE.test(changeForm.deposit)));

const terminateValid = computed(() =>
  !!terminateForm.templateId
  && !!terminateForm.terminateDate
  && !!terminateForm.reason.trim()
  && AMOUNT_RE.test(terminateForm.settleAmount));

async function loadSupplementTemplates() {
  templatesLoading.value = true;
  try {
    const res: any = await getTemplates({ bizType: 'supplement', status: 'published', pageSize: 100 });
    supplementTemplates.value = res.list;
  } finally { templatesLoading.value = false; }
}

function resetChangeForm() {
  changeForm.templateId = undefined;
  changeForm.reason = '';
  changeForm.amount = '';
  changeForm.deposit = '';
  changeForm.startDate = '';
  changeForm.endDate = '';
  changeForm.paymentMethod = '';
}

async function openChange(row: ContractListItem) {
  changeTarget = row;
  resetChangeForm();
  changeVisible.value = true;
  await loadSupplementTemplates();
}

async function openTerminate(row: ContractListItem) {
  changeTarget = row;
  terminateForm.templateId = undefined;
  terminateForm.terminateDate = '';
  terminateForm.reason = '';
  terminateForm.settleAmount = '';
  terminateVisible.value = true;
  await loadSupplementTemplates();
}

async function doChange() {
  if (!changeTarget || !changeValid.value) return;
  changeSubmitting.value = true;
  try {
    const res: any = await changeContract(changeTarget.id, {
      templateId: changeForm.templateId!,
      reason: changeForm.reason.trim(),
      amount: changeForm.amount || undefined,
      deposit: changeForm.deposit || undefined,
      startDate: changeForm.startDate || undefined,
      endDate: changeForm.endDate || undefined,
      paymentMethod: changeForm.paymentMethod || undefined,
    });
    ElMessage.success(`变更协议已生成（${res.contractNo}），请补齐参与方并发起签署`);
    changeVisible.value = false;
    await load(1);
  } catch { /* 拦截器已提示 */ } finally { changeSubmitting.value = false; }
}

async function doTerminate() {
  if (!changeTarget || !terminateValid.value) return;
  terminateSubmitting.value = true;
  try {
    const res: any = await terminateContract(changeTarget.id, {
      templateId: terminateForm.templateId!,
      terminateDate: terminateForm.terminateDate,
      reason: terminateForm.reason.trim(),
      settleAmount: terminateForm.settleAmount,
    });
    ElMessage.success(`解除协议已生成（${res.contractNo}），请补齐参与方并发起签署`);
    terminateVisible.value = false;
    await load(1);
  } catch { /* 拦截器已提示 */ } finally { terminateSubmitting.value = false; }
}

/** 从拦截器 reject 的错误中取后端 message（AxiosError 存于 response.data） */
function extractErrMsg(err: unknown): string {
  const e = err as { response?: { data?: { message?: string } }; message?: string };
  return e?.response?.data?.message || e?.message || '';
}

async function cancelChange(row: ContractListItem) {
  const rel: any = await getContractRelations(row.id);
  const candidates = (rel.list as ContractRelation[])
    .filter((r) => ['change', 'terminate'].includes(r.relationType)
      && !['voided', 'archived'].includes(String(r.relatedStatus)))
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  const target = candidates[0];
  if (!target) return ElMessage.warning('未找到可撤销的变更/解除协议');
  const label = target.relationType === 'terminate' ? '解除' : '变更';
  const ok = await ElMessageBox.confirm(
    `将撤销协议 ${target.relatedNo}（${label}），原合同恢复为「已生效」。确认撤销？`,
    `撤销${label}`,
    { type: 'warning' },
  ).then(() => true).catch(() => false);
  if (!ok) return;
  try {
    await cancelContractRelation(row.id, target.relationId, false);
    ElMessage.success(`已撤销${label}，协议 ${target.relatedNo} 已作废`);
    await load();
  } catch (err) {
    if (!extractErrMsg(err).includes('EC_CONTRACT_HAS_SIGNED')) return;
    const forceOk = await ElMessageBox.confirm(
      `协议 ${target.relatedNo} 已有参与方签署，强制撤销将作废该协议。是否继续？`,
      '已有签署，强制撤销？',
      { type: 'warning' },
    ).then(() => true).catch(() => false);
    if (!forceOk) return;
    try {
      await cancelContractRelation(row.id, target.relationId, true);
      ElMessage.success(`已强制撤销${label}，协议 ${target.relatedNo} 已作废`);
      await load();
    } catch { /* 拦截器已提示 */ }
  }
}

onMounted(() => load(1));
</script>

<style scoped>
.more-actions { margin-left: 10px; }
.due-days { margin-top: 2px; font-size: 12px; }
.pdf-preview { height: 68vh; border: 1px solid #ebeef5; border-radius: 4px; overflow: hidden; }
.pdf-preview iframe { width: 100%; height: 100%; border: 0; }
.preview-tip { margin: 8px 0 0; font-size: 12px; color: #909399; }
.prefill-source { font-size: 12px; color: #909399; line-height: 1.5; }
.page { padding: 16px; }
.page-header { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 12px; }
.page-header h2 { margin: 0; font-size: 18px; }
.desc { color: #909399; font-size: 12px; margin: 4px 0 0; }
.tabs { margin-bottom: 10px; }
.filters { display: flex; gap: 8px; align-items: center; margin-bottom: 12px; flex-wrap: wrap; }
.stats { margin-left: auto; color: #909399; font-size: 12px; }
.pager { margin-top: 12px; justify-content: flex-end; }
h4 { margin: 16px 0 8px; font-size: 13px; color: #303133; }
.qr-grid { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 12px; }
.qr-card { text-align: center; border: 1px solid #ebeef5; border-radius: 8px; padding: 10px; }
.qr-card img { width: 170px; height: 170px; }
.qr-card-name { font-size: 12px; color: #303133; margin-top: 4px; }
.qr-card-status { font-size: 12px; color: #409eff; margin-top: 2px; }
.sign-tip { color: #909399; font-size: 12px; margin-top: 10px; }
</style>
