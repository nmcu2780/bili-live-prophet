package prophet.ui

import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import prophet.db.Balance
import prophet.db.Bet
import prophet.db.Predict_bet
import prophet.db.ProphetDb
import prophet.db.Pvz_snap
import prophet.db.Pvz_tag
import prophet.core.AnchorCount
import prophet.core.Archive
import prophet.core.BalancePoint
import prophet.core.BetEvent
import prophet.core.Predict
import prophet.core.PvzCurrent
import prophet.core.PvzLevel
import prophet.core.PvzSnap
import prophet.core.PvzTag
import prophet.core.Question
import prophet.core.QuestionFilter
import prophet.core.Repository
import prophet.core.Room
import prophet.core.Sample
import prophet.core.Settings
import prophet.core.Status
import prophet.core.StorageStats
import prophet.core.Summary
import prophet.core.mergeQuestion
import prophet.db.Predict as PredictRow
import prophet.db.Question as QuestionRow
import prophet.db.Sample as SampleRow

private val json = Json { ignoreUnknownKeys = true }

private const val MARKET_ROOMS = "market:rooms"
private const val PREDICTS_AT = "predicts:at"

class DbRepository(
    db: ProphetDb,
    private val size: () -> Long,
    /** 只能一次跑一个任务 */
    private val io: CoroutineDispatcher,
) : Repository {
    private val sql = db.prophetQueries
    private val _version = MutableStateFlow(0L)
    override val version: StateFlow<Long> = _version

    private suspend fun <T> read(block: () -> T): T = withContext(io) { block() }

    /** block 返回有没有真的写 */
    private suspend fun write(block: () -> Boolean) = withContext(io) {
        if (sql.transactionWithResult { block() }) _version.update { it + 1 }
    }

    // ---------- 键值 ----------

    private inline fun <reified T> get(key: String): T? =
        sql.getKv(key).executeAsOneOrNull()?.let { json.decodeFromString<T>(it) }

    private inline fun <reified T> put(key: String, value: T) {
        sql.putKv(key, json.encodeToString(value))
    }

    override suspend fun loadSettings() = read { get<Settings>("settings") ?: Settings() }
    override suspend fun saveSettings(s: Settings) = read { put("settings", s) }

    // ---------- 题目 ----------

    @Suppress("LongParameterList")
    private fun toQuestion(
        id: String, anchorId: Long, roomId: Long, anchorName: String, title: String, options: String, counts: String?,
        ticket: Long, status: Long, correct: Long, openAt: Long, closeAt: Long, settledAt: Long, @Suppress("UNUSED_PARAMETER") time: Long,
        mine: Long?, gain: Long?,
    ) = Question(
        id, anchorId, roomId, anchorName, title, json.decodeFromString(options), counts?.let { json.decodeFromString(it) },
        ticket.toInt(), Status.of(status.toInt()), correct.toInt(), mine?.toInt() ?: 0, openAt, closeAt, settledAt, gain?.toInt(),
    )

    private fun Question.row() = QuestionRow(
        id, anchorId, roomId, anchorName, title, json.encodeToString(options), counts?.let { json.encodeToString(it) },
        ticket.toLong(), status.ordinal.toLong(), correct.toLong(), openAt, closeAt, settledAt, time,
    )

    private fun merge(account: Long, fresh: Question): Boolean {
        val old = sql.findQuestion(account, fresh.id, ::toQuestion).executeAsOneOrNull()
        val next = mergeQuestion(old, fresh)
        if (next == old) return false
        sql.putQuestion(next.row())
        if (next.mine > 0 && (old?.mine != next.mine || old.gain != next.gain)) {
            sql.putBet(Bet(account, next.id, next.mine.toLong(), next.gain?.toLong()))
        }
        return true
    }

    override suspend fun upsert(account: Long, questions: List<Question>, nowSec: Long) = write {
        var changed = false
        for (q in questions) {
            val counts = q.counts
            // 历史接口来的题没有直播间，不是实时人数，不采样
            if (q.anchorId != 0L && counts != null) {
                val before = sql.findQuestion(account, q.id, ::toQuestion).executeAsOneOrNull()
                if (before?.anchorId != q.anchorId || before.counts != counts) {
                    sql.putSample(SampleRow(q.id, nowSec, json.encodeToString(counts)))
                }
            }
            if (merge(account, q)) changed = true
        }
        changed
    }

    override suspend fun questions(account: Long, filter: QuestionFilter, limit: Int, offset: Int) = read {
        sql.questions(
            account, filter.from, filter.to, filter.anchorName, if (filter.mineOnly) 1 else 0, filter.outcome.ordinal.toLong(), limit.toLong(), offset.toLong(), ::toQuestion,
        ).executeAsList()
    }

    private fun summaryRow(account: Long, f: QuestionFilter) =
        sql.summary(account, f.from, f.to, f.anchorName, if (f.mineOnly) 1 else 0, f.outcome.ordinal.toLong()).executeAsOne()

    override suspend fun summary(account: Long, filter: QuestionFilter) = read {
        val r = summaryRow(account, filter)
        Summary(
            r.total.toInt(), r.decided?.toInt() ?: 0, r.first_wins?.toInt() ?: 0, r.played?.toInt() ?: 0, r.wins?.toInt() ?: 0,
            r.gain?.toInt() ?: 0,
        )
    }

    override suspend fun firstTime(account: Long, filter: QuestionFilter) = read { summaryRow(account, filter).first_time }

    override suspend fun anchors(account: Long, mineOnly: Boolean) = read {
        sql.anchors(account, if (mineOnly) 1 else 0) { name, count, _ -> AnchorCount(name, count.toInt()) }.executeAsList()
    }

    override suspend fun unresolved(account: Long, anchorId: Long, since: Long) = read {
        sql.unresolved(account, since, anchorId, ::toQuestion).executeAsList()
    }

    override suspend fun marketRooms() = read {
        val seen = sql.seenRooms { roomId, anchorId, name, _ -> Room(roomId, anchorId, name) }.executeAsList()
        (get<List<Room>>(MARKET_ROOMS).orEmpty() + seen).distinctBy { it.roomId }
    }

    override suspend fun addMarketRoom(room: Room) = read {
        val old = get<List<Room>>(MARKET_ROOMS).orEmpty()
        if (old.firstOrNull() != room) put(MARKET_ROOMS, (listOf(room) + old.filter { it.roomId != room.roomId }).take(100))
    }

    override suspend fun samples(questionId: String) = read {
        sql.samples(questionId) { _, t, counts -> Sample(t, json.decodeFromString(counts)) }.executeAsList()
    }

    override suspend fun results(ids: Collection<String>) = read {
        // 一条语句的参数个数有上限
        ids.chunked(500).flatMap { part -> sql.results(part) { id, correct -> id to correct.toInt() }.executeAsList() }.toMap()
    }

    // ---------- 余额 ----------

    override suspend fun bets(account: Long) = read {
        sql.bets(account) { t, gain, ticket -> BetEvent(t, gain.toInt(), ticket.toInt()) }.executeAsList()
    }

    override suspend fun balances(account: Long) = read {
        sql.balances(account) { t, v -> BalancePoint(t, v.toInt()) }.executeAsList()
    }

    override suspend fun addBalance(account: Long, point: BalancePoint) = write {
        if (sql.lastBalance(account).executeAsOneOrNull() == point.v.toLong()) return@write false
        sql.putBalance(Balance(account, point.t, point.v.toLong()))
        true
    }

    // ---------- 官方市场 ----------

    private fun Predict.row() = PredictRow(id, title, json.encodeToString(options), status.ordinal.toLong(), pool, time)

    override suspend fun savePredicts(list: List<Predict>) = write {
        var changed = false
        for (p in list) {
            val row = p.row()
            if (sql.findPredict(p.id).executeAsOneOrNull() == row) continue
            sql.putPredict(row)
            changed = true
        }
        changed
    }

    override suspend fun savePredictBets(account: Long, list: List<Predict>) = write {
        var changed = false
        for (p in list) {
            val old = sql.findPredict(p.id).executeAsOneOrNull()
            // 这里来的只有我投的选项，不能盖掉完整的；状态和时间可能更新
            val row = if (old == null) p.row() else if (p.status.ordinal > old.status) old.copy(status = p.status.ordinal.toLong(), time = p.time) else old
            if (row != old) {
                sql.putPredict(row)
                changed = true
            }
            val bet = Predict_bet(account, p.id, json.encodeToString(p.bets), p.profit)
            if (sql.findPredictBet(account, p.id).executeAsOneOrNull() != bet) {
                sql.putPredictBet(bet)
                changed = true
            }
        }
        changed
    }

    override suspend fun predicts(account: Long, filter: QuestionFilter, limit: Int) = read {
        sql.predicts(account, filter.from, filter.to, filter.outcome.ordinal.toLong(), limit.toLong()) { id, title, options, status, pool, time, bets, profit ->
            Predict(
                id, title, json.decodeFromString(options), Status.of(status.toInt()), pool, time,
                bets?.let { json.decodeFromString(it) } ?: emptyList(), profit,
            )
        }.executeAsList()
    }

    override suspend fun predictCount(account: Long, filter: QuestionFilter) = read {
        sql.predictCount(account, filter.from, filter.to, filter.outcome.ordinal.toLong()).executeAsOne().toInt()
    }

    override suspend fun predictsSyncedAt() = read { get<Long>(PREDICTS_AT) ?: 0 }
    override suspend fun setPredictsSyncedAt(sec: Long) = read { put(PREDICTS_AT, sec) }

    // ---------- PvZ ----------

    override suspend fun pvzCurrent(anchorId: Long) = read { get<PvzCurrent>("pvz:cur:$anchorId") }

    override suspend fun savePvzCurrent(anchorId: Long, cur: PvzCurrent?) = write {
        if (cur == null) sql.removeKv("pvz:cur:$anchorId") else put("pvz:cur:$anchorId", cur)
        true
    }

    override suspend fun pvzLevel(id: Long) = read { get<PvzLevel>("pvz:level:$id") }

    override suspend fun savePvzLevel(level: PvzLevel) = write {
        put("pvz:level:${level.id}", level)
        val snap = level.run { PvzSnap(fetchedAt, plays, completions, failures, abandons) }
        val last = sql.lastSnap(level.id, ::toSnap).executeAsOneOrNull()
        if (last?.copy(t = snap.t) != snap) putSnap(level.id, snap)
        true
    }

    @Suppress("UNUSED_PARAMETER")
    private fun toSnap(level: Long, t: Long, plays: Long, completions: Long, failures: Long, abandons: Long) =
        PvzSnap(t, plays.toInt(), completions.toInt(), failures.toInt(), abandons.toInt())

    private fun putSnap(level: Long, s: PvzSnap) {
        sql.putSnap(Pvz_snap(level, s.t, s.plays.toLong(), s.completions.toLong(), s.failures.toLong(), s.abandons.toLong()))
    }

    override suspend fun pvzSnaps(levelId: Long, from: Long, to: Long) = read { sql.snaps(levelId, from, to, ::toSnap).executeAsList() }

    override suspend fun pvzTags(anchorId: Long?) = read {
        sql.tags(anchorId).executeAsList().map { json.decodeFromString<PvzTag>(it) }
    }

    private fun putTag(t: PvzTag) {
        sql.putTag(Pvz_tag(t.prophetId, t.anchorUid, json.encodeToString(t)))
    }

    override suspend fun updatePvzTags(save: List<PvzTag>, remove: List<PvzTag>) = write {
        save.forEach(::putTag)
        remove.forEach { sql.removeTag(it.prophetId) }
        save.isNotEmpty() || remove.isNotEmpty()
    }

    // ---------- 数据管理 ----------

    override suspend fun stats(account: Long) = read {
        val c = sql.counts(account).executeAsOne()
        StorageStats(size(), c.questions.toInt(), c.mine.toInt(), c.balances.toInt(), c.tags.toInt())
    }

    override suspend fun export() = read {
        sql.transactionWithResult {
            val rows = sql.allQuestions { id, a, r, n, title, o, c, ticket, s, correct, open, close, settled, time ->
                toQuestion(id, a, r, n, title, o, c, ticket, s, correct, open, close, settled, time, null, null)
            }.executeAsList()
            val byId = rows.associateBy { it.id }
            val samples = sql.allSamples().executeAsList().groupBy({ it.question_id }) { Sample(it.t, json.decodeFromString(it.counts)) }
            Archive(
                history = sql.allBets().executeAsList().groupBy({ it.account }) { b ->
                    byId.getValue(b.question_id).copy(mine = b.mine.toInt(), gain = b.gain?.toInt())
                },
                // 没有直播间的是只在历史里见过的题
                rooms = rows.filter { it.anchorId != 0L }.map { it to samples[it.id].orEmpty() },
                balances = sql.allBalances().executeAsList().groupBy({ it.account }) { BalancePoint(it.t, it.v.toInt()) },
                pvzCurrent = sql.kvPrefix("pvz:cur:").executeAsList()
                    .associate { it.k.removePrefix("pvz:cur:").toLong() to json.decodeFromString(it.v) },
                pvzLevels = sql.kvPrefix("pvz:level:").executeAsList().map { json.decodeFromString(it.v) },
                pvzSnaps = sql.allSnaps().executeAsList().groupBy({ it.level }) {
                    toSnap(it.level, it.t, it.plays, it.completions, it.failures, it.abandons)
                },
                pvzTags = sql.tags(null).executeAsList().map { json.decodeFromString(it) },
            )
        }
    }

    override suspend fun import(archive: Archive) = write {
        for ((q, samples) in archive.rooms) {
            merge(0, q)
            samples.forEach { sql.putSample(SampleRow(q.id, it.t, json.encodeToString(it.counts))) }
        }
        archive.history.forEach { (account, list) -> list.forEach { merge(account, it) } }
        archive.balances.forEach { (account, list) -> list.forEach { sql.putBalance(Balance(account, it.t, it.v.toLong())) } }
        archive.pvzCurrent.forEach { (anchor, cur) -> if (get<PvzCurrent>("pvz:cur:$anchor") == null) put("pvz:cur:$anchor", cur) }
        archive.pvzLevels.forEach { l ->
            if ((get<PvzLevel>("pvz:level:${l.id}")?.fetchedAt ?: 0) < l.fetchedAt) put("pvz:level:${l.id}", l)
        }
        archive.pvzSnaps.forEach { (level, list) -> list.forEach { putSnap(level, it) } }
        archive.pvzTags.forEach(::putTag)
        true
    }

    override suspend fun clear() = write {
        sql.clearQuestions()
        sql.clearBets()
        sql.clearSamples()
        sql.clearBalances()
        sql.clearPredicts()
        sql.clearPredictBets()
        sql.removeKv(PREDICTS_AT)
        sql.clearSnaps()
        sql.clearTags()
        sql.clearPvzKv()
        true
    }
}
