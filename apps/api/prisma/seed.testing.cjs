// prisma/seed.testing.cjs

const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcryptjs');

// --------------------------------------------------
// 1. Validate the database target
// --------------------------------------------------

const databaseUrl = process.env.DIRECT_URL;

if (!databaseUrl) {
  throw new Error('DIRECT_URL is not configured.');
}

const parsedUrl = new URL(databaseUrl);

const expectedHost = 'ep-shiny-hall-adlka7rq.c-2.us-east-1.aws.neon.tech';

const expectedDatabase = '/neondb_testing';

if (
  parsedUrl.hostname !== expectedHost ||
  parsedUrl.pathname !== expectedDatabase
) {
  throw new Error(
    'Safety check failed: this seed script can only run against the testing database.',
  );
}

// --------------------------------------------------
// 2. Initialize Prisma
// --------------------------------------------------

const prisma = new PrismaClient({
  datasources: {
    db: {
      url: databaseUrl,
    },
  },
});

// --------------------------------------------------
// 3. Create testing administrator
// --------------------------------------------------

async function seedAdmin() {
  const email = process.env.TESTING_ADMIN_EMAIL;
  const password = process.env.TESTING_ADMIN_PASSWORD;

  if (!email || !password || password.length < 12) {
    throw new Error(
      'Configure TESTING_ADMIN_EMAIL and a strong TESTING_ADMIN_PASSWORD of at least 12 characters.',
    );
  }

  const passwordHash = await bcrypt.hash(password, 10);

  const admin = await prisma.user.upsert({
    where: {
      userId: 'admin',
    },

    // Preserve an existing administrator
    // on subsequent seed executions.
    update: {},

    create: {
      email,
      userId: 'admin',
      userIdSetAt: new Date(),
      name: 'Testing Admin',
      role: 'ADMIN',
      passwordHash,
      active: true,
      mustChangePassword: true,
      passwordVersion: 1,
    },
  });

  console.log('Testing administrator available:', admin.userId);
}

// --------------------------------------------------
// 4. Execute testing seed
// --------------------------------------------------

async function main() {
  console.log('Starting testing database seed...');
  console.log('Database:', parsedUrl.pathname);
  console.log('Host:', parsedUrl.hostname);

  await seedAdmin();

  console.log('M2M client creation skipped.');
  console.log('Testing database seed completed successfully.');
}

main()
  .catch((error) => {
    console.error('Testing seed failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
