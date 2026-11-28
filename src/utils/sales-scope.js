async function getVisibleSalesIds(prisma, user) {
    if (!user || !user.isActive) return [];
    if (user.role === "OPERATION_DIRECTOR") {
        const users = await prisma.user.findMany({ where: { role: "SALES_MAN", isActive: true }, select: { id: true } });
        return users.map(item => item.id);
    }
    if (user.role === "SALES_MANAGER") {
        const teams = await prisma.team.findMany({
            where: { managerId: user.id, isActive: true },
            select: { members: { where: { role: "SALES_MAN", isActive: true }, select: { id: true } } }
        });
        return [...new Set(teams.flatMap(team => team.members.map(member => member.id)))];
    }
    return user.role === "SALES_MAN" ? [user.id] : [];
}
module.exports = { getVisibleSalesIds };
