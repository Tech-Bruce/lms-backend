/**
 * GESSDEMN LMS - Order.paymentId Index Migration Script
 *
 * Migration:
 * Replaces the legacy sparse unique index on `paymentId` with a partial unique index
 * that indexes only documents where `paymentId` is an actual string.
 *
 * This prevents MongoDB E11000 duplicate key errors on uncompleted orders where
 * `paymentId` is explicitly set to `null`.
 *
 * Flags:
 *   --dry-run   : Inspects current indexes and checks for duplicate payment IDs without modifying DB.
 *   --rollback  : Reverts to the legacy sparse unique index.
 */

const mongoose = require('mongoose');
const dotenv = require('dotenv');
const path = require('path');

dotenv.config({ path: path.join(__dirname, '..', '.env') });

const Order = require('../models/Order');

async function migrateOrderIndex(options = {}) {
  const isDryRun = options.dryRun || process.argv.includes('--dry-run');
  const isRollback = options.rollback || process.argv.includes('--rollback');

  console.log('\n======================================================');
  console.log(`📦 Order.paymentId Index Migration ${isDryRun ? '(DRY RUN)' : isRollback ? '(ROLLBACK)' : ''}`);
  console.log('======================================================\n');

  const collection = Order.collection;

  // 1. Inspect existing indexes on the collection
  console.log('1. Inspecting existing indexes on orders collection...');
  let existingIndexes = [];
  try {
    existingIndexes = await collection.indexes();
    console.log(`Found ${existingIndexes.length} existing index(es):`);
    existingIndexes.forEach((idx) => {
      console.log(`  - Name: "${idx.name}", Keys: ${JSON.stringify(idx.key)}, Options: ${JSON.stringify({ unique: idx.unique, sparse: idx.sparse, partialFilterExpression: idx.partialFilterExpression })}`);
    });
  } catch (err) {
    console.error('Error fetching indexes (collection might be empty or uncreated):', err.message);
  }

  // 2. Scan for duplicate string payment IDs before creating unique index
  console.log('\n2. Pre-checking existing string payment IDs for duplicates...');
  const duplicates = await collection
    .aggregate([
      { $match: { paymentId: { $type: 'string', $ne: '' } } },
      { $group: { _id: '$paymentId', count: { $sum: 1 }, orderIds: { $push: '$orderId' } } },
      { $match: { count: { $gt: 1 } } },
    ])
    .toArray();

  if (duplicates.length > 0) {
    console.error(`❌ CRITICAL: Found ${duplicates.length} duplicate paymentId group(s)! Migration aborted to prevent data corruption.`);
    duplicates.forEach((dup) => {
      console.error(`  - paymentId: "${dup._id}" is shared by ${dup.count} orders: [${dup.orderIds.join(', ')}]`);
    });
    return { success: false, reason: 'duplicate_payment_ids_found', duplicates };
  }

  console.log('✅ Pre-check passed: Zero duplicate string payment IDs detected.');

  if (isDryRun) {
    console.log('\n[DRY RUN] No index modifications performed. Exiting.');
    return { success: true, dryRun: true };
  }

  // 3. Find existing paymentId index name (commonly paymentId_1)
  const existingPaymentIdx = existingIndexes.find((idx) => idx.key && idx.key.paymentId === 1);

  if (isRollback) {
    console.log('\n3. [ROLLBACK] Reverting to sparse unique index...');
    if (existingPaymentIdx) {
      console.log(`Dropping current index "${existingPaymentIdx.name}"...`);
      await collection.dropIndex(existingPaymentIdx.name);
    }
    console.log('Creating legacy sparse unique index...');
    await collection.createIndex({ paymentId: 1 }, { unique: true, sparse: true, name: 'paymentId_1' });
    console.log('✅ Rollback complete: paymentId_1 restored with { unique: true, sparse: true }.');
    return { success: true, rolledBack: true };
  }

  // 4. Execute Forward Migration
  console.log('\n3. Executing partial unique index migration...');

  // If already partial with string filter, no action needed
  if (
    existingPaymentIdx &&
    existingPaymentIdx.unique &&
    existingPaymentIdx.partialFilterExpression &&
    existingPaymentIdx.partialFilterExpression.paymentId &&
    existingPaymentIdx.partialFilterExpression.paymentId.$type === 'string'
  ) {
    console.log('✅ The partial unique index is already in place. No modification required.');
    return { success: true, alreadyApplied: true };
  }

  // Drop old index if present
  if (existingPaymentIdx) {
    console.log(`Dropping old index "${existingPaymentIdx.name}"...`);
    await collection.dropIndex(existingPaymentIdx.name);
    console.log(`Old index "${existingPaymentIdx.name}" dropped successfully.`);
  }

  // Create new partial unique index
  console.log('Creating new partial unique index on { paymentId: 1 } where paymentId is string...');
  const newIndexName = await collection.createIndex(
    { paymentId: 1 },
    {
      unique: true,
      partialFilterExpression: { paymentId: { $type: 'string' } },
      name: 'paymentId_1_partial_string',
    }
  );

  console.log(`✅ Success: Created partial unique index "${newIndexName}".`);
  console.log('Uncompleted orders with paymentId: null will now coexist safely without duplicate key conflicts.\n');

  return { success: true, newIndexName };
}

if (require.main === module) {
  const DB = (process.env.DATABASE || '').replace('<PASSWORD>', process.env.DATABASE_PASSWORD || '');
  if (!DB) {
    console.error('DATABASE connection string not found in environment.');
    process.exit(1);
  }

  mongoose
    .connect(DB)
    .then(async () => {
      console.log('Connected to MongoDB.');
      await migrateOrderIndex();
      await mongoose.disconnect();
      process.exit(0);
    })
    .catch((err) => {
      console.error('Database connection error:', err.message);
      process.exit(1);
    });
}

module.exports = migrateOrderIndex;
