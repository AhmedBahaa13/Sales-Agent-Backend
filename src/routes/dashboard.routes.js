const express = require("express");
const { authenticateToken } = require("../middleware/auth.middleware");

const router = express.Router();
router.use(authenticateToken);

const PERIOD_DAYS = {
    "7d": 7,
    "30d": 30,
    "90d": 90,
    "365d": 365
};

function getStartDate(period) {
    const days = PERIOD_DAYS[period];
    if (!days) return null;
    return new Date(Date.now() - days * 24 * 60 * 60 * 1000);
}

function groupByMonth(rows, dateSelector) {
    const counts = new Map();
    for (const row of rows) {
        const date = dateSelector(row);
        if (!date) continue;
        const d = new Date(date);
        if (Number.isNaN(d.getTime())) continue;
        const key = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");
        counts.set(key, (counts.get(key) || 0) + 1);
    }
    return [...counts.entries()].sort(([a], [b]) => a.localeCompare(b))
        .map(([label, value]) => ({ label, value }));
}

function countBy(rows, selector) {
    const values = new Map();
    for (const row of rows) {
        const label = selector(row);
        if (!label) continue;
        values.set(label, (values.get(label) || 0) + 1);
    }
    return [...values.entries()]
        .map(([label, value]) => ({ label, value }))
        .sort((a, b) => b.value - a.value || a.label.localeCompare(b.label));
}

function getSalesIdsForRole(user, users, teams) {
    if (user.role === "OPERATION_DIRECTOR") {
        return users.map(item => item.id);
    }
    if (user.role === "SALES_MANAGER") {
        const teamIds = new Set(teams.filter(team => team.managerId === user.id).map(team => team.id));
        return users.filter(item => item.teamId && teamIds.has(item.teamId)).map(item => item.id);
    }
    return [user.id];
}

function buildManagerHierarchy(user, salesUsers, teams, visits) {
    const visitsBySalesId = new Map();
    for (const visit of visits) {
        const rows = visitsBySalesId.get(visit.salesId) || [];
        rows.push(visit);
        visitsBySalesId.set(visit.salesId, rows);
    }

    const managers = [];
    const managersById = new Map();
    for (const team of teams) {
        let manager = managersById.get(team.managerId);
        if (!manager) {
            manager = { id: team.managerId, name: team.manager.fullName, visitCount: 0, teams: [], unassignedVisits: [] };
            managersById.set(team.managerId, manager);
            managers.push(manager);
        }

        const teamVisitCount = team.members.reduce(
            (count, member) => count + (visitsBySalesId.get(member.id)?.length || 0),
            0
        );
        manager.visitCount += teamVisitCount;
        manager.teams.push({
            id: team.id,
            name: team.name,
            visitCount: teamVisitCount,
            agents: team.members.map(member => {
                const memberVisits = visitsBySalesId.get(member.id) || [];
                return {
                    id: member.id,
                    name: member.fullName,
                    visitCount: memberVisits.length,
                    visits: memberVisits.map(visit => ({
                        id: visit.id,
                        recordType: visit.activityType === "MEETING" ? "MEETING" : "APP_VISIT",
                        activityType: visit.activityType || "VISIT",
                        type: visit.activityType || "VISIT",
                        clientName: visit.client.name,
                        clientPhone: visit.client.phone,
                        source: visit.source,
                        scheduledAt: visit.startedAt,
                        startedAt: visit.startedAt,
                        endedAt: visit.endedAt,
                        status: visit.status,
                        salesAgent: visit.sales.fullName
                    }))
                };
            })
        });
    }

    const unassignedAgents = user.role === "OPERATION_DIRECTOR"
        ? salesUsers
            .filter(sales => !sales.teamId)
            .map(sales => ({
                id: sales.id,
                name: sales.fullName,
                visitCount: (visitsBySalesId.get(sales.id) || []).length,
                visits: []
            }))
        : [];

    return {
        managers,
        unassignedAgents,
        unassignedVisits: [],
        summary: {
            managers: teams.length ? managersById.size : 0,
            teams: teams.length,
            unassignedAgents: salesUsers.filter(sales => !sales.teamId).length,
            visits: visits.length,
            unassignedVisits: 0
        }
    };
}

router.get("/metrics", async (req, res, next) => {
    try {
        const { getVisibleSalesIds } = require("../utils/sales-scope");
        const salesIds = await getVisibleSalesIds(req.prisma, req.currentUser);
        const period = String(req.query.period || "thisMonth");
        const now = new Date();
        let startDate = null;

        if (period === "thisMonth") {
            startDate = new Date(now.getFullYear(), now.getMonth(), 1);
        } else if (period === "30d") {
            startDate = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
        } else if (period === "90d") {
            startDate = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);
        } else if (period !== "all") {
            return res.status(400).json({ message: "Unsupported dashboard period" });
        }

        const emptyMetrics = { meetings: 0, visits: 0, orientations: 0, workshops: 0, ads: 0 };
        if (!salesIds.length) {
            return res.json({
                period,
                metrics: emptyMetrics,
                performance: { completed: 0, pending: 0, completionRate: 0, averageDurationMinutes: null },
                trend: [],
                activityMix: Object.entries(emptyMetrics).map(([type, count]) => ({ type, count }))
            });
        }

        const dateFilter = startDate ? { gte: startDate } : undefined;
        const adWhere = { salesId: { in: salesIds }, ...(dateFilter ? { createdAt: dateFilter } : {}) };

        const placeholders = salesIds.map(() => "?").join(",");
        const dateClause = startDate ? " AND `startedAt` >= ?" : "";
        const dateParams = startDate ? [startDate] : [];
        const [visitStatsRows, activityStatsRows, ads] = await Promise.all([
            req.prisma.$queryRawUnsafe(
                "SELECT `activityType`, COUNT(*) AS total, " +
                "COALESCE(SUM(`status` = 'COMPLETED'), 0) AS completed, " +
                "COALESCE(SUM(`status` = 'IN_PROGRESS'), 0) AS pending " +
                "FROM `visit` WHERE `salesId` IN (" + placeholders + ")" + dateClause +
                " GROUP BY `activityType`",
                ...salesIds, ...dateParams
            ),
            req.prisma.$queryRawUnsafe(
                "SELECT `activityType`, COUNT(*) AS total, " +
                "COALESCE(SUM(`status` = 'COMPLETED'), 0) AS completed, " +
                "COALESCE(SUM(`status` = 'IN_PROGRESS'), 0) AS pending " +
                "FROM `orientation` WHERE `salesId` IN (" + placeholders + ")" + dateClause +
                " GROUP BY `activityType`",
                ...salesIds, ...dateParams
            ),
            req.prisma.ad.count({ where: adWhere })
        ]);

        const toCount = value => Number(value ?? 0);
        const visitStats = new Map(visitStatsRows.map(row => [String(row.activityType || "VISIT"), row]));
        const regularVisitStats = visitStats.get("VISIT") || {};
        const meetingStats = visitStats.get("MEETING") || {};
        const activityStats = new Map(activityStatsRows.map(row => [String(row.activityType), row]));
        const orientationStats = activityStats.get("ORIENTATION") || {};
        const workshopStats = activityStats.get("WORKSHOP") || {};
        const visits = toCount(regularVisitStats.total);
        const meetings = toCount(meetingStats.total);
        const orientations = toCount(orientationStats.total);
        const workshops = toCount(workshopStats.total);
        const completedVisits = toCount(regularVisitStats.completed);
        const pendingVisits = toCount(regularVisitStats.pending);
        const completedMeetings = toCount(meetingStats.completed);
        const pendingMeetings = toCount(meetingStats.pending);
        const completedOrientations = toCount(orientationStats.completed);
        const pendingOrientations = toCount(orientationStats.pending);
        const completedWorkshops = toCount(workshopStats.completed);
        const pendingWorkshops = toCount(workshopStats.pending);
        const completed = completedVisits + completedMeetings + completedOrientations + completedWorkshops;
        const pending = pendingVisits + pendingMeetings + pendingOrientations + pendingWorkshops;
        const tracked = completed + pending;
        const avgSql =
            "SELECT AVG(TIMESTAMPDIFF(SECOND, startedAt, endedAt)) / 60 AS averageMinutes FROM (" +
            "SELECT startedAt, endedAt FROM visit WHERE salesId IN (" + placeholders + ") AND status = 'COMPLETED' AND endedAt IS NOT NULL" + dateClause +
            " UNION ALL " +
            "SELECT startedAt, endedAt FROM orientation WHERE salesId IN (" + placeholders + ") AND status = 'COMPLETED' AND endedAt IS NOT NULL" + dateClause +
            ") AS completed_activities";
        const avgRows = await req.prisma.$queryRawUnsafe(
            avgSql, ...salesIds, ...dateParams, ...salesIds, ...dateParams
        );
        const avg = avgRows[0]?.averageMinutes;
        const averageDurationMinutes = avg == null ? null : Math.round(Number(avg));

        const sixMonthsAgo = new Date(now.getFullYear(), now.getMonth() - 5, 1);
        async function monthlyCounts(table, dateColumn) {
            const sql =
            "SELECT DATE_FORMAT(`" + dateColumn + "`, '%Y-%m') AS monthKey, COUNT(*) AS total " +
                "FROM `" + table + "` WHERE salesId IN (" + placeholders + ") AND `" + dateColumn + "` >= ? " +
                "GROUP BY DATE_FORMAT(`" + dateColumn + "`, '%Y-%m')";
            return req.prisma.$queryRawUnsafe(sql, ...salesIds, sixMonthsAgo);
        }
        const [visitMonths, orientationMonths, adMonths] = await Promise.all([
            req.prisma.$queryRawUnsafe(
                "SELECT DATE_FORMAT(`startedAt`, '%Y-%m') AS monthKey, `activityType`, COUNT(*) AS total " +
                "FROM `visit` WHERE `salesId` IN (" + placeholders + ") AND `startedAt` >= ? " +
                "GROUP BY DATE_FORMAT(`startedAt`, '%Y-%m'), `activityType`",
                ...salesIds, sixMonthsAgo
            ),
            req.prisma.$queryRawUnsafe(
                "SELECT DATE_FORMAT(`startedAt`, '%Y-%m') AS monthKey, `activityType`, COUNT(*) AS total " +
                "FROM `orientation` WHERE `salesId` IN (" + placeholders + ") AND `startedAt` >= ? " +
                "GROUP BY DATE_FORMAT(`startedAt`, '%Y-%m'), `activityType`",
                ...salesIds, sixMonthsAgo
            ),
            monthlyCounts("ad", "createdAt")
        ]);
        const makeMap = rows => new Map(rows.map(row => [String(row.monthKey), Number(row.total)]));
        const visitMap = new Map(visitMonths.map(row => [
            String(row.activityType || "VISIT") + ":" + String(row.monthKey),
            Number(row.total)
        ]));
        const orientationMap = new Map(orientationMonths.map(row => [
            String(row.activityType) + ":" + String(row.monthKey),
            Number(row.total)
        ]));
        const adMap = makeMap(adMonths);
        const trend = [];
        for (let offset = 5; offset >= 0; offset -= 1) {
            const month = new Date(now.getFullYear(), now.getMonth() - offset, 1);
            const key = month.getFullYear() + "-" + String(month.getMonth() + 1).padStart(2, "0");
            const visitCount = visitMap.get("VISIT:" + key) || 0;
            const meetingCount = visitMap.get("MEETING:" + key) || 0;
            const orientationCount = orientationMap.get("ORIENTATION:" + key) || 0;
            const workshopCount = orientationMap.get("WORKSHOP:" + key) || 0;
            const adCount = adMap.get(key) || 0;
            trend.push({
                month: key,
                label: month.toLocaleString("en", { month: "short" }),
                visits: visitCount,
                meetings: meetingCount,
                orientations: orientationCount,
                workshops: workshopCount,
                ads: adCount,
                total: visitCount + meetingCount + orientationCount + workshopCount + adCount
            });
        }

        const metrics = { meetings, visits, orientations, workshops, ads };
        return res.json({
            period,
            generatedAt: new Date().toISOString(),
            metrics,
            performance: {
                completed,
                pending,
                completionRate: tracked ? Math.round(completed / tracked * 100) : 0,
                averageDurationMinutes
            },
            trend,
            activityMix: Object.entries(metrics).map(([type, count]) => ({ type, count }))
        });
    } catch (error) {
        return next(error);
    }
});

router.get("/admin-visits", async (req, res, next) => {
    try {
        const user = await req.prisma.user.findUnique({
            where: { id: req.userId },
            select: { id: true, fullName: true, email: true, phone: true, role: true, teamId: true, isActive: true }
        });
        if (!user || !user.isActive) return res.status(401).json({ message: "User account is unavailable" });
        if (user.role !== "OPERATION_DIRECTOR" && user.role !== "SALES_MANAGER") {
            return res.status(403).json({ message: "Admin visit access is required" });
        }

        const [salesUsers, teams] = await Promise.all([
            req.prisma.user.findMany({
                where: { role: "SALES_MAN" },
                select: { id: true, fullName: true, email: true, teamId: true }
            }),
            req.prisma.team.findMany({
                where: user.role === "OPERATION_DIRECTOR"
                    ? { isActive: true }
                    : { managerId: user.id, isActive: true },
                include: {
                    manager: { select: { id: true, fullName: true } },
                    members: {
                        where: { role: "SALES_MAN" },
                        select: { id: true, fullName: true, email: true, role: true, isActive: true }
                    }
                },
                orderBy: { name: "asc" }
            })
        ]);

        const salesIds = getSalesIdsForRole(user, salesUsers, teams);
        const visits = salesIds.length
            ? await req.prisma.visit.findMany({
                where: { salesId: { in: salesIds } },
                orderBy: { startedAt: "desc" },
                select: {
                    id: true,
                    salesId: true,
                    source: true,
                    activityType: true,
                    startedAt: true,
                    endedAt: true,
                    status: true,
                    client: { select: { name: true, phone: true } },
                    sales: { select: { fullName: true } }
                }
            })
            : [];

        return res.json({
            user,
            managerHierarchy: buildManagerHierarchy(user, salesUsers, teams, visits)
        });
    } catch (error) {
        return next(error);
    }
});

router.get("/overview", async (req, res, next) => {
    try {
        const user = await req.prisma.user.findUnique({
            where: { id: req.userId },
            select: {
                id: true, fullName: true, email: true, phone: true,
                role: true, teamId: true, isActive: true
            }
        });
        if (!user || !user.isActive) return res.status(401).json({ message: "User account is unavailable" });

        const periodValue = String(req.query.period || "all");
        const period = periodValue === "all" || PERIOD_DAYS[periodValue] ? periodValue : "30d";
        const startDate = getStartDate(period);

        const [salesUsers, teams] = await Promise.all([
            req.prisma.user.findMany({
                where: { role: "SALES_MAN" },
                select: { id: true, fullName: true, email: true, teamId: true }
            }),
            req.prisma.team.findMany({
                where: user.role === "OPERATION_DIRECTOR"
                    ? { isActive: true }
                    : user.role === "SALES_MANAGER"
                        ? { managerId: user.id, isActive: true }
                        : user.teamId ? { id: user.teamId, isActive: true } : { id: "__none__" },
                include: {
                    manager: { select: { id: true, fullName: true } },
                    members: {
                        where: {
                            role: "SALES_MAN",
                            ...(user.role === "SALES_MAN" ? { id: user.id } : {})
                        },
                        select: { id: true, fullName: true, email: true, role: true, isActive: true }
                    }
                },
                orderBy: { name: "asc" }
            })
        ]);

        const salesIds = getSalesIdsForRole(user, salesUsers, teams);
        const effectiveSalesIds = user.role === "SALES_MAN" ? [user.id] : salesIds;

        const [orientations, visits, ads, allCompanies] = await Promise.all([
            effectiveSalesIds.length ? req.prisma.orientation.findMany({
                where: {
                    salesId: { in: effectiveSalesIds },
                    ...(startDate ? { createdAt: { gte: startDate } } : {})
                },
                include: {
                    company: { select: { id: true, name: true } },
                    sales: { select: { id: true, fullName: true, email: true } }
                },
                orderBy: { createdAt: "desc" }
            }) : Promise.resolve([]),
            effectiveSalesIds.length ? req.prisma.visit.findMany({
                where: {
                    salesId: { in: effectiveSalesIds },
                    ...(startDate ? { startedAt: { gte: startDate } } : {})
                },
                include: {
                    client: { select: { id: true, name: true, phone: true, email: true } },
                    clientSource: { select: { id: true, sourceType: true, name: true, phone: true, details: true } },
                    sales: { select: { id: true, fullName: true, email: true } }
                },
                orderBy: { startedAt: "desc" }
            }) : Promise.resolve([]),
            effectiveSalesIds.length ? req.prisma.ad.findMany({
                where: {
                    salesId: { in: effectiveSalesIds },
                    ...(startDate ? { createdAt: { gte: startDate } } : {})
                },
                include: { sales: { select: { id: true, fullName: true, email: true } } },
                orderBy: { createdAt: "desc" }
            }) : Promise.resolve([]),
            user.role === "OPERATION_DIRECTOR"
                ? req.prisma.company.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } })
                : effectiveSalesIds.length
                    ? req.prisma.company.findMany({
                        where: { orientations: { some: { salesId: { in: effectiveSalesIds } } } },
                        select: { id: true, name: true },
                        orderBy: { name: "asc" }
                    })
                    : Promise.resolve([])
        ]);

        const visitRecords = visits.filter(visit => (visit.activityType || "VISIT") === "VISIT");
        const meetingRecords = visits.filter(visit => visit.activityType === "MEETING");
        const ownVisits = visitRecords.filter(visit => visit.salesId === user.id);
        const completedVisits = visitRecords.filter(visit => visit.status === "COMPLETED");
        const inProgressVisits = visitRecords.filter(visit => visit.status === "IN_PROGRESS");
        const orientationOnly = orientations.filter(item => item.activityType === "ORIENTATION");
        const workshops = orientations.filter(item => item.activityType === "WORKSHOP");

        const databaseVisits = visits.map(visit => ({
            id: visit.id,
            recordType: visit.activityType === "MEETING" ? "MEETING" : "APP_VISIT",
            activityType: visit.activityType || "VISIT",
            type: visit.activityType || "VISIT",
            salesId: visit.salesId,
            salesAgent: visit.sales.fullName,
            createdBy: visit.sales.fullName,
            clientId: visit.clientId,
            clientName: visit.client.name,
            clientPhone: visit.client.phone,
            clientEmail: visit.client.email,
            source: visit.source,
            clientSourceId: visit.clientSourceId,
            clientSourceType: visit.clientSource?.sourceType || null,
            clientSourceName: visit.clientSource?.name || null,
            clientSourcePhone: visit.clientSource?.phone || null,
            clientSourceDetails: visit.clientSource?.details || null,
            startedAt: visit.startedAt,
            scheduledAt: visit.startedAt,
            endedAt: visit.endedAt,
            startLatitude: Number(visit.startLatitude),
            startLongitude: Number(visit.startLongitude),
            endLatitude: visit.endLatitude == null ? null : Number(visit.endLatitude),
            endLongitude: visit.endLongitude == null ? null : Number(visit.endLongitude),
            status: visit.status,
            notes: visit.notes,
            createdAt: visit.createdAt
        }));

        const appActivities = orientations.map(item => ({
            id: item.id,
            recordType: "ORIENTATION",
            activityType: item.activityType,
            companyId: item.companyId,
            companyName: item.company.name,
            brokerAdmin: item.brokerAdmin,
            status: item.status,
            startedAt: item.startedAt,
            endedAt: item.endedAt,
            startLatitude: item.startLatitude == null ? null : Number(item.startLatitude),
            startLongitude: item.startLongitude == null ? null : Number(item.startLongitude),
            endLatitude: item.endLatitude == null ? null : Number(item.endLatitude),
            endLongitude: item.endLongitude == null ? null : Number(item.endLongitude),
            createdAt: item.createdAt,
            salesId: item.salesId,
            salesAgent: item.sales.fullName,
            email: item.sales.email
        }));

        const adRecords = ads.map(ad => ({
            id: ad.id,
            salesId: ad.salesId,
            salesAgent: ad.sales.fullName,
            link: ad.link,
            createdAt: ad.createdAt
        }));
        const adActivityRows = adRecords.map(item => ({
            ...item,
            recordType: "AD",
            activityType: "AD",
            startedAt: item.createdAt,
            scheduledAt: item.createdAt,
            createdBy: item.salesAgent
        }));
        const combinedRecent = [
            ...databaseVisits,
            ...appActivities.map(item => ({
                ...item,
                scheduledAt: item.startedAt,
                createdBy: item.salesAgent
            })),
            ...adActivityRows
        ].sort((a, b) => new Date(b.startedAt || b.createdAt || 0) - new Date(a.startedAt || a.createdAt || 0));

        const teamPayload = teams.map(team => ({
            id: team.id,
            name: team.name,
            managerId: team.managerId,
            managerName: team.manager.fullName,
            membersCount: team.members.length,
            members: team.members
        }));

        const summary = {
            companies: allCompanies.length,
            members: effectiveSalesIds.length,
            teams: teams.length,
            visits: visitRecords.length,
            visitsInPeriod: visitRecords.length,
            completedVisits: completedVisits.length,
            pendingVisits: inProgressVisits.length,
            cancelledVisits: 0,
            sourceRecords: 0,
            sourceCompanies: allCompanies.length,
            sourceAgents: 0,
            sourceManagers: 0,
            sourceTeams: teams.length,
            sourceGroups: 0,
            dropdownCompanies: 0
        };

        const activityMetrics = {
            meetings: meetingRecords.length,
            visits: visitRecords.length,
            orientations: orientationOnly.length,
            workshops: workshops.length,
            ads: ads.length
        };
        const visibleTeamsById = new Map(teams.map(team => [team.id, team]));
        const salesUsersById = new Map(salesUsers.map(sales => [sales.id, sales]));

        const visitsByTeam = countBy(visitRecords, visit => {
            const sales = salesUsersById.get(visit.salesId);
            return sales?.teamId
                ? visibleTeamsById.get(sales.teamId)?.name
                : "Unassigned";
        });
        const visitsByClient = countBy(visitRecords, visit => visit.client.name);
        const visitsByCreator = countBy(visitRecords, visit => visit.sales.fullName);
        const orientationByCompany = countBy(orientations, item => item.company.name);
        const orientationByAgent = countBy(orientations, item => item.sales.fullName);
        const orientationByManager = countBy(orientations, item => {
            const sales = salesUsersById.get(item.salesId);
            const team = sales?.teamId ? visibleTeamsById.get(sales.teamId) : null;
            return team?.manager?.fullName;
        });

        const managerHierarchy = user.role === "OPERATION_DIRECTOR" || user.role === "SALES_MANAGER"
            ? buildManagerHierarchy(user, salesUsers, teams, visits)
            : null;

        return res.json({
            success: true,
            generatedAt: new Date().toISOString(),
            period,
            user,
            scope: {
                role: user.role,
                dataScope: user.role === "OPERATION_DIRECTOR" ? "ALL" : user.role === "SALES_MANAGER" ? "MANAGED_TEAMS" : "USER",
                salesIds: effectiveSalesIds,
                visitsTotal: visits.length + orientations.length,
                appVisitsTotal: visits.length,
                orientationVisitsTotal: orientations.length,
                visitsReturned: visits.length + orientations.length
            },
            summary,
            personalSummary: {
                total: ownVisits.length,
                completed: ownVisits.filter(visit => visit.status === "COMPLETED").length,
                pending: ownVisits.filter(visit => visit.status === "IN_PROGRESS").length,
                averageDurationMinutes: null,
                completionRate: ownVisits.length
                    ? Math.round(ownVisits.filter(visit => visit.status === "COMPLETED").length / ownVisits.length * 100)
                    : 0
            },
            activityMetrics,
            charts: {
                visitsByMonth: groupByMonth(visits, item => item.startedAt),
                activityByMonth: groupByMonth([...visits, ...orientations, ...ads], item => item.startedAt || item.createdAt),
                visitsByStatus: [
                    { label: "IN_PROGRESS", value: inProgressVisits.length },
                    { label: "COMPLETED", value: completedVisits.length }
                ],
                visitsByCompany: visitsByClient,
                visitsByTeam,
                visitsByCreator,
                visitsByAssignee: [],
                orientationByMonth: groupByMonth(orientations, item => item.startedAt),
                orientationByType: [
                    { label: "ORIENTATION", value: orientationOnly.length },
                    { label: "WORKSHOP", value: workshops.length }
                ],
                orientationByCompany,
                orientationByAgent,
                orientationByManager,
                personalVisitsTrend: groupByMonth(ownVisits, item => item.startedAt),
                personalVisitsByStatus: [
                    { label: "IN_PROGRESS", value: ownVisits.filter(item => item.status === "IN_PROGRESS").length },
                    { label: "COMPLETED", value: ownVisits.filter(item => item.status === "COMPLETED").length }
                ]
            },
            companies: allCompanies,
            teams: teamPayload,
            companyMembers: [],
            managerHierarchy,
            appActivities,
            ads: adRecords,
            recentAds: adRecords.slice(0, 20),
            orientationVisits: appActivities.map(item => ({
                id: item.id,
                recordType: "ORIENTATION",
                companyId: item.companyId,
                companyName: item.companyName,
                brokerAdmin: item.brokerAdmin,
                salesAgent: item.salesAgent,
                type: item.activityType,
                status: item.status,
                activityType: item.activityType,
                startedAt: item.startedAt,
                endedAt: item.endedAt,
                startLatitude: item.startLatitude,
                startLongitude: item.startLongitude,
                endLatitude: item.endLatitude,
                endLongitude: item.endLongitude,
                scheduledAt: item.startedAt,
                createdBy: item.salesAgent
            })),
            databaseVisits,
            recentVisits: combinedRecent.slice(0, 30),
            personalRecentVisits: databaseVisits.filter(item => item.salesId === user.id).slice(0, 10),
            orientationSource: { status: "database", scope: user.role, recordsReturned: orientations.length },
            dataQuality: { sourceRecordsMissingEmail: 0, sourceRecordsMissingAgent: 0, sourceRecordsMissingCompany: 0 },
            lastGoogleSheetSyncAt: null
        });
    } catch (error) {
        return next(error);
    }
});

module.exports = router;
