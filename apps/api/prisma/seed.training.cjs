
// prisma/seed.training.cjs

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

const expectedHost =
  'ep-shy-mouse-ady3t9sg.c-2.us-east-1.aws.neon.tech';

const expectedDatabase = '/neondb_training';

if (
  parsedUrl.hostname !== expectedHost ||
  parsedUrl.pathname !== expectedDatabase
) {
  throw new Error(
    'Safety check failed: this seed script can only run against the training database.'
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
// 3. Create training administrator
// --------------------------------------------------

async function seedAdmin() {
  const email = process.env.TRAINING_ADMIN_EMAIL;
  const password = process.env.TRAINING_ADMIN_PASSWORD;

  if (!email || !password || password.length < 12) {
    throw new Error(
      'Configure TRAINING_ADMIN_EMAIL and a strong TRAINING_ADMIN_PASSWORD of at least 12 characters.'
    );
  }

  const passwordHash = await bcrypt.hash(password, 10);

  const admin = await prisma.user.upsert({
    where: {
      userId: 'admin',
    },

    // Preserve an existing administrator on subsequent runs.
    update: {},

    create: {
      email,
      userId: 'admin',
      userIdSetAt: new Date(),
      name: 'Training Admin',
      role: 'ADMIN',
      passwordHash,
      active: true,
      mustChangePassword: true,
      passwordVersion: 1,
    },
  });

  console.log('Training administrator available:', admin.userId);
}

// --------------------------------------------------
// 4. Execute training seed
// --------------------------------------------------

async function main() {
  console.log('Starting training database seed...');
  console.log('Database:', parsedUrl.pathname);
  console.log('Host:', parsedUrl.hostname);

  await seedAdmin();

  console.log('M2M client creation skipped.');
  console.log('Training database seed completed successfully.');
}

main()
  .catch((error) => {
    console.error('Training seed failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
