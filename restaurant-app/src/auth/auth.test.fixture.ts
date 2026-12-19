export const someUserId = "11111111-1111-4111-8111-111111111111";

export async function seedTestUser(id: string): Promise<void> {
    const {createAuthPrismaClient} = await import("../prisma/client");
    const authPrisma = createAuthPrismaClient();
    try {
        await authPrisma.user.upsert({
            where: {id},
            update: {},
            create: {id, name: "Test User", emailEnc: `enc-${id}`, emailHash: `email-${id}`, phoneEnc: `enc-${id}`, phoneHash: `phone-${id}`, passwordHash: `pw-${id}`},
        });
    } finally {
        await authPrisma.$disconnect();
    }
}
