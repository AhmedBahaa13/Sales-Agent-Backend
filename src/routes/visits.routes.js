const express = require("express");
const { authenticateToken, allowRoles } = require("../middleware/auth.middleware");
const {
    getVisitOptions,
    listVisits,
    startVisit,
    completeVisit
} = require("../services/visits.service");

const router = express.Router();
router.use(authenticateToken);

const clean = value => value == null ? null : String(value).trim() || null;

router.get("/", async (req, res, next) => {
    try {
        const requestedType = clean(req.query.activityType)?.toUpperCase() || null;
        if (requestedType && !["VISIT", "MEETING"].includes(requestedType)) {
            return res.status(400).json({ message: "Activity type must be VISIT or MEETING" });
        }
        const rows = await listVisits(req.prisma, req.currentUser, requestedType);
        const visits = rows.map(visit => ({
            id: visit.id,
            recordType: visit.activityType === "MEETING" ? "MEETING" : "APP_VISIT",
            activityType: visit.activityType || "VISIT",
            type: visit.activityType || "VISIT",
            salesId: visit.salesId,
            salesAgent: visit.sales.fullName,
            createdBy: visit.sales.fullName,
            companyId: visit.company?.id || null,
            companyName: visit.company?.name || null,
            clientName: visit.client.name,
            clientPhone: visit.client.phone,
            source: visit.source,
            clientSourceType: visit.clientSource?.sourceType || null,
            clientSourceName: visit.clientSource?.name || null,
            startedAt: visit.startedAt,
            endedAt: visit.endedAt,
            startLatitude: Number(visit.startLatitude),
            startLongitude: Number(visit.startLongitude),
            endLatitude: visit.endLatitude == null ? null : Number(visit.endLatitude),
            endLongitude: visit.endLongitude == null ? null : Number(visit.endLongitude),
            status: visit.status,
            notes: visit.notes,
            createdAt: visit.createdAt
        }));
        return res.json({ visits });
    } catch (error) {
        return next(error);
    }
});

router.get("/options", async (req, res, next) => {
    try {
        return res.json(await getVisitOptions(req.prisma, req.userId));
    } catch (error) {
        if (error.status) return res.status(error.status).json({ message: error.message });
        return next(error);
    }
});

router.post("/", allowRoles("SALES_MAN"), async (req, res, next) => {
    try {
        const visit = await startVisit(req.prisma, req.userId, req.body || {});
        return res.status(201).json({
            success: true,
            message: visit.activityType === "MEETING" ? "Meeting started successfully" : "Visit started successfully",
            visit: {
                id: visit.id,
                salesId: visit.salesId,
                salesName: visit.sales.fullName,
                client: visit.client,
                source: visit.source,
                recordType: visit.activityType === "MEETING" ? "MEETING" : "APP_VISIT",
                activityType: visit.activityType || "VISIT",
                clientSource: visit.clientSource,
                company: visit.company,
                startedAt: visit.startedAt,
                endedAt: null,
                startLatitude: Number(visit.startLatitude),
                startLongitude: Number(visit.startLongitude),
                endLatitude: null,
                endLongitude: null,
                status: visit.status,
                notes: visit.notes,
                createdAt: visit.createdAt
            }
        });
    } catch (error) {
        if (error.status) return res.status(error.status).json({ message: error.message });
        return next(error);
    }
});

router.patch("/:id/complete", allowRoles("SALES_MAN"), async (req, res, next) => {
    try {
        const visitId = clean(req.params.id);
        if (!visitId) return res.status(400).json({ message: "Visit ID is required" });
        const visit = await completeVisit(req.prisma, req.userId, visitId, req.body || {});
        return res.json({
            success: true,
            message: visit.activityType === "MEETING" ? "Meeting completed successfully" : "Visit completed successfully",
            visit
        });
    } catch (error) {
        if (error.status) return res.status(error.status).json({ message: error.message });
        return next(error);
    }
});

module.exports = router;
