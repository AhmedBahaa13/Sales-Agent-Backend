const express = require("express");
const { authenticateToken, allowRoles } = require("../middleware/auth.middleware");
const { normalizeAdInput, detectAdSource } = require("../services/ads.service");

const router = express.Router();
router.use(authenticateToken);

async function visibleSalesIds(prisma, user) {
    if (user.role === "OPERATION_DIRECTOR") {
        const users = await prisma.user.findMany({
            where: { role: "SALES_MAN" },
            select: { id: true }
        });
        return users.map(item => item.id);
    }
    if (user.role === "SALES_MANAGER") {
        const teams = await prisma.team.findMany({
            where: { managerId: user.id, isActive: true },
            select: { members: { where: { role: "SALES_MAN" }, select: { id: true } } }
        });
        return teams.flatMap(team => team.members.map(member => member.id));
    }
    return [user.id];
}

router.get("/", async (req, res, next) => {
    try {
        const salesIds = await visibleSalesIds(req.prisma, req.currentUser);
        const rows = salesIds.length ? await req.prisma.ad.findMany({
            where: { salesId: { in: salesIds } },
            include: { sales: { select: { id: true, fullName: true } } },
            orderBy: { createdAt: "desc" }
        }) : [];
        const ads = rows.map(ad => ({
            ...ad,
            title: ad.title?.trim() || `${ad.adSource || detectAdSource(ad.link)} Ad`,
            adSource: ad.adSource || detectAdSource(ad.link)
        }));
        return res.json({ ads });
    } catch (error) {
        return next(error);
    }
});

router.post("/", allowRoles("SALES_MAN"), async (req, res, next) => {
    try {
        let input;
        try {
            input = normalizeAdInput(req.body || {});
        } catch (error) {
            return res.status(error.status || 400).json({ message: error.message });
        }

        const ad = await req.prisma.ad.create({
            data: {
                salesId: req.userId,
                title: input.title,
                link: input.link,
                adSource: input.adSource
            },
            select: { id: true, salesId: true, title: true, link: true, adSource: true, createdAt: true }
        });
        return res.status(201).json({ success: true, ad });
    } catch (error) {
        return next(error);
    }
});

module.exports = router;
