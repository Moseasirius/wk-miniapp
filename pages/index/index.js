// 接口地址：
// - 模拟器调试：http://127.0.0.1:8080（后端跑在本机）
// - 真机调试：改成电脑局域网 IP（当前 192.168.0.108），手机与电脑同一 WiFi
// - 正式发布：必须是 HTTPS 域名（小程序要求），后端需配证书
const baseUrl = "https://api.mosea.online"
const MOCK = false

Page({
  data: {
    hasLogin: false,
    openid: "",
    userId: 0,
    userInfo: {},
    customStart: "09:00",
    customEnd: "17:00",
    mainView: "calendar", // calendar=日历考勤 clock=打卡
    showDetail: false, // 整月明细默认收起
    dayInfo: null, // 选中日期的上下班信息
    showMakeup: false, // 补卡表单
    makeupDate: "", // 补卡日期 YYYY-MM-DD
    makeupStart: "", // 补卡上班时间 HH:mm
    makeupEnd: "", // 补卡下班时间 HH:mm
    makeupRemark: "", // 补卡备注
    dayOpenId: null, // 补卡日期里未结束打卡的记录 id（用于补下班）
    todayOpenId: null, // 今天是否有未结束的打卡（决定打卡页按钮显示补卡还是补下班）
    selectedDate: (() => {
      const n = new Date()
      const pad = x => (x < 10 ? '0' : '') + x
      return `${n.getFullYear()}-${pad(n.getMonth() + 1)}-${pad(n.getDate())}`
    })(),
    periodOffset: 0, // 月历偏移（0=本月，1=上个月...）
    page: 1,
    pageSize: 10,
    total: 0,
    totalPages: 1,
    filterList: [],
    rangeText: "",
    summary: [],
    today: "",
    blanks: [],
    nowText: (() => {
      const n = new Date()
      const pad = x => (x < 10 ? '0' : '') + x
      return pad(n.getHours()) + ':' + pad(n.getMinutes())
    })(),
    dateText: "",
    periodStats: { hours: 0, overtime: 0, days: 0 },
    working: false,
    workingStart: 0, // 上班打卡的时间戳(ms)，用于计算已上班时长
    workedText: "0.0h", // 已上班时长
    stats: { day: {}, week: {}, month: {}, year: {} }
  },

  // 统一请求封装（自动附带 openid 供后端鉴权）
  request(url, data) {
    return new Promise((resolve, reject) => {
      wx.request({
        url: `${baseUrl}${url}`,
        method: "POST",
        header: { "content-type": "application/json" },
        data: { ...(data || {}), openid: wx.getStorageSync("openid") || "" },
        success: (res) => {
          if (res.data && res.data.code === 0) {
            resolve(res.data.data)
          } else {
            const msg = (res.data && res.data.msg) || "请求失败"
            if (msg === "登录状态无效") {
              // 后端不认识这个身份（换了 appid/服务器），清掉旧身份后静默重新登录
              ;["openid", "user_id", "nickname"].forEach((k) => wx.removeStorageSync(k))
              this.setData({ hasLogin: false })
              // 防止重复触发：仅在首次失效时重登
              if (!this._relogining) {
                this._relogining = true
                this.silentLogin()
                setTimeout(() => { this._relogining = false }, 3000)
              }
            }
            reject(new Error(msg))
          }
        },
        fail: () => reject(new Error("后端请求失败，请确认服务已启动"))
      })
    })
  },

  onLoad() {
    const openid = wx.getStorageSync("openid")
    const userId = wx.getStorageSync("user_id")
    if (openid && userId) {
      this.setData({
        hasLogin: true,
        openid,
        userId,
        userInfo: { nickname: wx.getStorageSync("nickname") || "用户" },
        customStart: wx.getStorageSync("std_start") || "09:00",
        customEnd: wx.getStorageSync("std_end") || "17:00"
      })
      this.refresh()
    } else {
      // 无本地身份时静默登录：wx.login 不弹授权窗，用户可先浏览界面
      this.silentLogin()
    }
    this.startClock()
  },

  // 静默登录：拿 code 换 openid，全程无弹窗、无需用户手动授权
  silentLogin() {
    if (MOCK) {
      this.setData({
        hasLogin: true,
        openid: "mock001",
        userId: 1,
        userInfo: { nickname: "测试用户" }
      })
      this.refresh()
      return
    }
    wx.login({
      success: async (res) => {
        try {
          const data = await this.request("/api/wx/login", { code: res.code })
          wx.setStorageSync("openid", data.openid)
          wx.setStorageSync("user_id", data.user_id)
          this.setData({ openid: data.openid, userId: data.user_id, hasLogin: true })
          const nickname = "测试用户"
          await this.request("/api/user/save", {
            openid: data.openid,
            nickname,
            std_start: this.data.customStart,
            std_end: this.data.customEnd
          })
          wx.setStorageSync("nickname", nickname)
          this.setData({ userInfo: { nickname } })
          this.refresh()
        } catch (e) {
          // 静默登录失败不打断浏览，界面照常可见，下次 onShow 会重试
        }
      }
    })
  },

  // 实时时钟
  startClock() {
    this.updateClock()
    if (!this._timer) {
      this._timer = setInterval(() => this.updateClock(), 1000)
    }
  },
  updateClock() {
    const now = new Date()
    const pad = n => (n < 10 ? '0' : '') + n
    const week = '日一二三四五六'[now.getDay()]
    const patch = {
      nowText: pad(now.getHours()) + ':' + pad(now.getMinutes()),
      dateText: `${now.getFullYear()}年${now.getMonth() + 1}月${now.getDate()}日 周${week}`
    }
    if (this.data.working && this.data.workingStart) {
      const h = Math.max(0, (Date.now() - this.data.workingStart) / 3600000)
      patch.workedText = (Math.floor(h * 10) / 10).toFixed(1) + 'h'
    }
    this.setData(patch)
  },
  onUnload() {
    if (this._timer) {
      clearInterval(this._timer)
      this._timer = null
    }
  },

  // 从按天/按月汇总计算时段概览
  calcPeriodStats(summary) {
    let hours = 0, overtime = 0, days = 0
    for (const s of summary || []) {
      hours += s.hours || 0
      overtime += s.overtime || 0
      if ((s.hours || 0) > 0) days++
    }
    return {
      hours: Math.round(hours * 10) / 10,
      overtime: Math.round(overtime * 10) / 10,
      days
    }
  },

  wxLogin() {
    if (MOCK) {
      this.setData({
        hasLogin: true,
        openid: "mock001",
        userId: 1,
        userInfo: { nickname: "测试用户" }
      })
      this.refresh()
      wx.showToast({ title: "登录成功（模拟）" })
      return
    }
    wx.login({
      success: async (res) => {
        try {
          const data = await this.request("/api/wx/login", { code: res.code })
          wx.setStorageSync("openid", data.openid)
          wx.setStorageSync("user_id", data.user_id)
          this.setData({ openid: data.openid, userId: data.user_id })

          // 保存用户信息 + 标准上下班时间
          const nickname = "测试用户"
          await this.request("/api/user/save", {
            openid: data.openid,
            nickname,
            std_start: this.data.customStart,
            std_end: this.data.customEnd
          })
          wx.setStorageSync("nickname", nickname)
          this.setData({ hasLogin: true, userInfo: { nickname } })
          this.refresh()
          wx.showToast({ title: "登录成功" })
        } catch (e) {
          wx.showToast({ title: e.message || "登录失败", icon: "none" })
        }
      }
    })
  },

  // 修改标准上下班时间：本地保存 + 同步后端（加班由服务端计算）
  bindCustomStart(e) {
    this.saveStdTimes({ customStart: e.detail.value })
  },
  bindCustomEnd(e) {
    this.saveStdTimes({ customEnd: e.detail.value })
  },
  saveStdTimes(patch) {
    const next = { ...patch }
    const stdStart = next.customStart || this.data.customStart
    const stdEnd = next.customEnd || this.data.customEnd
    this.setData({ ...next, customStart: stdStart, customEnd: stdEnd })
    wx.setStorageSync("std_start", stdStart)
    wx.setStorageSync("std_end", stdEnd)
    this.request("/api/user/save", {
      openid: this.data.openid,
      std_start: stdStart,
      std_end: stdEnd
    }).catch(() => {})
  },

  refresh() {
    this._lastRefresh = Date.now()
    this.getRecordList()
    this.getStats()
    this.checkRunning()
    this.getDayDetail()
  },

  // 切后台再回来时刷新统计（30 秒内不重复刷）
  onShow() {
    if (this.data.hasLogin) {
      if (Date.now() - (this._lastRefresh || 0) > 30000) {
        this.refresh()
      }
    } else {
      // 上次静默登录失败，回到页面时重试
      this.silentLogin()
    }
  },

  // 检查是否有未结束的打卡（页面加载后恢复状态）
  async checkRunning() {
    if (MOCK) return
    try {
      const data = await this.request("/api/record/list", {
        user_id: this.data.userId, tab: 0, page: 1, page_size: 100
      })
      const open = (data.list || []).find(i => !i.end_time)
      let workingStart = 0
      if (open && open.start_time) {
        workingStart = new Date(String(open.start_time).replace(/-/g, '/')).getTime() || 0
      }
      this.setData({ working: !!open, workingStart, todayOpenId: open ? open.id : null })
    } catch (e) { /* 忽略 */ }
  },

  async clockIn() {
    if (this.data.working) {
      wx.showToast({ title: "你已经上班了，请先下班", icon: "none" })
      return
    }
    try {
      if (MOCK) {
        this.setData({ working: true, workingStart: Date.now(), workedText: "0.0h" })
        wx.showToast({ title: "上班打卡成功" })
        return
      }
      await this.request("/api/record/start", { user_id: this.data.userId })
      this.setData({ working: true })
      wx.showToast({ title: "上班打卡成功" })
      this.refresh()
    } catch (e) {
      wx.showToast({ title: e.message || "打卡失败", icon: "none" })
    }
  },

  async clockOut() {
    if (!this.data.working) {
      wx.showToast({ title: "请先上班打卡", icon: "none" })
      return
    }
    try {
      if (!MOCK) {
        await this.request("/api/record/end", { user_id: this.data.userId })
      }
      this.setData({ working: false, workingStart: 0, workedText: "0.0h" })
      wx.showToast({ title: "下班打卡成功" })
      this.refresh()
    } catch (e) {
      wx.showToast({ title: e.message || "打卡失败", icon: "none" })
    }
  },

  // 翻月：上一月 / 下一月
  prevMonth() {
    this.setData({ periodOffset: this.data.periodOffset + 1, page: 1, showDetail: false })
    this.getRecordList()
  },
  nextMonth() {
    if (this.data.periodOffset <= 0) return
    this.setData({ periodOffset: this.data.periodOffset - 1, page: 1, showDetail: false })
    this.getRecordList()
  },

  // 主视图切换：日历 / 打卡
  switchMain(e) {
    const view = e.currentTarget.dataset.view
    if (view === this.data.mainView) return
    this.setData({ mainView: view, showDetail: false })
  },

  // 展开/收起整月明细
  toggleDetail() {
    const next = !this.data.showDetail
    if (next) {
      this.setData({ showDetail: true, page: 1 })
      this.getRecordList()
    } else {
      this.setData({ showDetail: false })
    }
  },

  // 点击日历某天 → 下方直接显示该天上下班时间
  tapCalDay(e) {
    const date = e.currentTarget.dataset.date
    if (!date || date === this.data.selectedDate) return
    this.setData({ selectedDate: date, dayInfo: null })
    this.getDayDetail()
  },

  // ===== 补卡（打卡页） =====
  // 日历页当天卡片上的补卡/补下班入口：切到打卡页并预选该日期
  fixDay() {
    this.setData({
      mainView: "clock",
      showMakeup: true,
      makeupDate: this.data.selectedDate,
      makeupStart: "",
      makeupEnd: "",
      makeupRemark: "",
      dayOpenId: null
    })
    this.fetchMakeupDay()
  },
  openMakeup() {
    this.setData({
      showMakeup: true,
      makeupDate: this.data.today || this.data.selectedDate,
      makeupStart: "",
      makeupEnd: "",
      makeupRemark: "",
      dayOpenId: null
    })
    this.fetchMakeupDay()
  },
  cancelMakeup() {
    this.setData({ showMakeup: false })
  },
  bindMakeupDate(e) {
    this.setData({ makeupDate: e.detail.value, dayOpenId: null })
    this.fetchMakeupDay()
  },
  bindMakeupStart(e) {
    this.setData({ makeupStart: e.detail.value })
  },
  bindMakeupEnd(e) {
    this.setData({ makeupEnd: e.detail.value })
  },
  bindMakeupRemark(e) {
    this.setData({ makeupRemark: e.detail.value })
  },
  // 查询补卡日期是否有未结束的打卡（决定是补下班还是补整段）
  async fetchMakeupDay() {
    if (MOCK) return
    try {
      const data = await this.request("/api/record/list", {
        user_id: this.data.userId,
        tab: 0,
        date: this.data.makeupDate,
        page: 1,
        page_size: 100
      })
      const open = (data.list || []).find(i => !i.end_time)
      this.setData({ dayOpenId: open ? open.id : null })
    } catch (e) { /* 静默失败 */ }
  },
  async confirmMakeup() {
    const { makeupDate, makeupStart, makeupEnd, dayOpenId } = this.data
    if (dayOpenId) {
      // 补下班：给未结束的记录补一个结束时间
      if (!makeupEnd) {
        wx.showToast({ title: "请选择下班时间", icon: "none" })
        return
      }
      try {
        await this.request("/api/record/end", {
          user_id: this.data.userId,
          id: dayOpenId,
          end_time: `${makeupDate} ${makeupEnd}:00`
        })
        wx.showToast({ title: "补下班成功" })
        this.setData({ showMakeup: false })
        this.refresh()
      } catch (e) {
        wx.showToast({ title: e.message || "补下班失败", icon: "none" })
      }
      return
    }
    if (!makeupStart || !makeupEnd) {
      wx.showToast({ title: "请选择上班和下班时间", icon: "none" })
      return
    }
    if (makeupEnd <= makeupStart) {
      wx.showToast({ title: "下班时间需晚于上班时间", icon: "none" })
      return
    }
    try {
      await this.request("/api/record/add", {
        user_id: this.data.userId,
        start_time: `${makeupDate} ${makeupStart}:00`,
        end_time: `${makeupDate} ${makeupEnd}:00`,
        remark: this.data.makeupRemark.trim() || "补卡"
      })
      wx.showToast({ title: "补卡成功" })
      this.setData({ showMakeup: false })
      this.refresh()
    } catch (e) {
      wx.showToast({ title: e.message || "补卡失败", icon: "none" })
    }
  },

  // 查询选中日期的上下班时间（最早上班/最晚下班）
  async getDayDetail() {
    if (MOCK) return
    try {
      const data = await this.request("/api/record/list", {
        user_id: this.data.userId,
        tab: 0,
        date: this.data.selectedDate,
        page: 1,
        page_size: 100
      })
      const list = data.list || []
      let first = "", last = ""
      let openId = null
      for (const i of list) {
        const st = (i.start_time || '').split(' ')[1] || ''
        const et = i.end_time ? i.end_time.split(' ')[1] : ''
        if (st && (!first || st < first)) first = st
        if (et && (!last || et > last)) last = et
        if (!i.end_time && !openId) openId = i.id // 有未结束的打卡
      }
      const s = (data.summary || [])[0] || {}
      this.setData({
        dayOpenId: openId,
        dayInfo: list.length ? {
          first,
          last: last || "未下班",
          hours: s.hours || 0,
          overtime: s.overtime || 0,
          count: list.length
        } : null
      })
    } catch (e) { /* 静默失败，保持上次数据 */ }
  },

  // 明细字段拆分，便于单行展示
  fmtList(list) {
    return list.map(i => ({
      ...i,
      date_part: (i.start_time || '').split(' ')[0].slice(5),
      time_part: (i.start_time || '').split(' ')[1] || '',
      end_part: i.end_time ? i.end_time.split(' ')[1] : '未下班',
      hasOT: i.overtime && i.overtime !== '0.0 小时'
    }))
  },

  prevPage() {
    if (this.data.page <= 1) return
    this.setData({ page: this.data.page - 1 })
    this.getRecordList()
  },
  nextPage() {
    if (this.data.page >= this.data.totalPages) return
    this.setData({ page: this.data.page + 1 })
    this.getRecordList()
  },

  // 服务端筛选 + 分页，返回时长/加班时长
  async getRecordList() {
    if (MOCK) {
      const mockList = []
      const base = new Date()
      base.setHours(9, 0, 0, 0)
      for (let i = 0; i < 25; i++) {
        const s = new Date(base.getTime() - i * 24 * 3600 * 1000)
        const e = new Date(s.getTime() + 10.5 * 3600 * 1000)
        mockList.push({
          id: i,
          start_time: s.toLocaleString(),
          end_time: e.toLocaleString(),
          duration: "10.5 小时",
          overtime: "1.5 小时",
          remark: "正常上班"
        })
      }
      this.setData({
        filterList: mockList,
        total: mockList.length,
        totalPages: 1,
        periodStats: { hours: 10.5, overtime: 1.5, days: mockList.length }
      })
      return
    }
    try {
      wx.showLoading({ title: "加载中" })
      const data = await this.request("/api/record/list", {
        user_id: this.data.userId,
        tab: 2,
        offset: this.data.periodOffset,
        page: this.data.page,
        page_size: this.data.pageSize
      })
      const summary = data.summary || []
      const filterList = this.fmtList(data.list || [])
      this.setData({
        filterList,
        total: data.total || 0,
        totalPages: Math.max(1, Math.ceil((data.total || 0) / this.data.pageSize)),
        rangeText: data.range || "",
        summary,
        today: data.today || "",
        blanks: new Array(data.blanks || 0),
        periodStats: this.calcPeriodStats(summary)
      })
    } catch (e) {
      wx.showToast({ title: e.message || "获取记录失败", icon: "none" })
    } finally {
      wx.hideLoading()
    }
  },

  async getStats() {
    if (MOCK) return
    try {
      const data = await this.request("/api/stats", { user_id: this.data.userId })
      this.setData({ stats: data || {} })
    } catch (e) { /* 统计失败不阻塞 */ }
  },

  async deleteRecord(e) {
    const id = e.currentTarget.dataset.id
    const confirm = await new Promise(resolve =>
      wx.showModal({
        title: "删除记录",
        content: "确定要删除这条工时记录吗？",
        success: res => resolve(res.confirm)
      })
    )
    if (!confirm) return
    try {
      await this.request("/api/record/delete", { user_id: this.data.userId, id })
      wx.showToast({ title: "已删除" })
      this.refresh()
    } catch (err) {
      wx.showToast({ title: err.message || "删除失败", icon: "none" })
    }
  },

  exportCSV() {
    wx.downloadFile({
      url: `${baseUrl}/api/record/export?user_id=${this.data.userId}&openid=${encodeURIComponent(this.data.openid || wx.getStorageSync("openid") || "")}`,
      success: (res) => {
        if (res.statusCode !== 200) {
          wx.showToast({ title: "导出失败", icon: "none" })
          return
        }
        wx.shareFileMessage({
          filePath: res.filePath,
          success: () => {},
          fail: () => wx.showToast({ title: "已下载到临时目录", icon: "none" })
        })
      },
      fail: () => wx.showToast({ title: "导出失败", icon: "none" })
    })
  }
})
