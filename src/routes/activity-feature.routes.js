const express = require("express");
const { authenticateToken, allowRoles } = require("../middleware/auth.middleware");
const {
    getBrokerActivityOptions,
    listBrokerActivities,
    createBrokerActivity,
    completeBrokerActivity
} = require("../services/broker-activities.service");

function createActivityFeatureRouter(activityType) {
    const router = express.Router();
    router.use(authenticateToken);

    router.get("/options", async (req, res, next) => {
        try {
            const options = await getBrokerActivityOptions(req.prisma, req.userId);
            return res.json({
                companies: activityType === "WORKSHOP" ? options.eligibleBrokers : options.companies
            });
        } catch (error) {
            if (error.status) return res.status(error.status).json({ message: error.message });
            return next(error);
        }
    });

    router.get("/", async (req, res, next) => {
        try {
            const rows = await listBrokerActivities(req.prisma, req.currentUser, activityType);
            const activities = rows.map(activity => ({
                id: activity.id,
                recordType: "ORIENTATION",
                activityType: activity.activityType,
                type: activity.activityType,
                companyId: activity.company.id,
                companyName: activity.company.name,
                brokerAdmin: activity.brokerAdmin,
                status: activity.status,
                startedAt: activity.startedAt,
                endedAt: activity.endedAt,
                startLatitude: activity.startLatitude == null ? null : Number(activity.startLatitude),
                startLongitude: activity.startLongitude == null ? null : Number(activity.startLongitude),
                endLatitude: activity.endLatitude == null ? null : Number(activity.endLatitude),
                endLongitude: activity.endLongitude == null ? null : Number(activity.endLongitude),
                salesId: activity.salesId,
                salesAgent: activity.sales.fullName,
                email: activity.sales.email,
                createdAt: activity.createdAt
            }));
            return res.json({ activities });
        } catch (error) {
            return next(error);
        }
    });

    router.post("/", allowRoles("SALES_MAN"), async (req, res, next) => {
        try {
            const activity = await createBrokerActivity(req.prisma, req.userId, {
                ...(req.body || {}),
                activityType
            });
            return res.status(201).json({
                success: true,
                message: activityType === "WORKSHOP"
                    ? "Workshop started successfully"
                    : "Orientation started successfully",
                activity
            });
        } catch (error) {
            if (error.status) return res.status(error.status).json({ message: error.message });
            return next(error);
        }
    });

    router.patch("/:id/complete", allowRoles("SALES_MAN"), async (req, res, next) => {
        try {
            const activityId = String(req.params.id || "").trim();
            if (!activityId) return res.status(400).json({ message: "Activity ID is required" });
            const activity = await completeBrokerActivity(
                req.prisma,
                req.userId,
                activityId,
                req.body || {},
                activityType
            );
            return res.json({ success: true, message: "Activity completed successfully", activity });
        } catch (error) {
            if (error.status) return res.status(error.status).json({ message: error.message });
            return next(error);
        }
    });

    return router;
}

module.exports = { createActivityFeatureRouter };
