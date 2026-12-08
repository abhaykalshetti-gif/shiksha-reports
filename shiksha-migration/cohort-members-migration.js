const { Client } = require('pg');
const dbConfig = require('./db');

console.log('=== Loading cohort-members-migration.js ===');

/**
 * Mapping of fieldId (UUIDs) to column names in the destination "CohortMember" table.
 * The fieldIds come from the source "Fields" table.
 */
const FIELD_ID_TO_COLUMN_MAPPING = {
  '69a9dba2-e05e-40cd-a39c-047b9b676b5c': 'Subject',
  'e0767693-f79d-4630-82c8-965137743844': 'Fees',
  'f93c0ac3-f827-4794-9457-441fa1057b42': 'Board',
  '809e03a0-da84-458a-854b-4cae45c403da': 'Registration',
};

async function migrateCohortMembers() {
  console.log('=== STARTING COHORT MEMBERS MIGRATION ===');
  const sourceClient = new Client(dbConfig.source);
  const destClient = new Client(dbConfig.destination);

  try {
    assertFieldIdsConfigured();

    await sourceClient.connect();
    console.log('[COHORT MEMBERS] Connected to source database');
    await destClient.connect();
    console.log('[COHORT MEMBERS] Connected to destination database');

    const query = `
      SELECT
        cm."cohortMembershipId",
        cm."cohortId",
        cm."userId",
        cm.status,
        cm."cohortAcademicYearId",
        cm."createdAt",
        cm."updatedAt",
        cay."academicYearId",
        cm."statusReason"
      FROM public."CohortMembers" cm
      LEFT JOIN public."CohortAcademicYear" cay
        ON cm."cohortAcademicYearId" = cay."cohortAcademicYearId"
      where cm."statusReason"='Auto-assigned by Navapatham cron job'
    `;

    const res = await sourceClient.query(query);
    console.log(`[COHORT MEMBERS] Found ${res.rows.length} cohort member records to migrate.`);
    for (const row of res.rows) {
      console.log(`[COHORT MEMBERS] Migrating CohortMemberID=${row.cohortMembershipId}`);
      await upsertCohortMember(destClient, row);
      // After processing the cohort member, migrate its field values
      await migrateCohortMemberFieldValues(sourceClient, destClient, row.cohortMembershipId);
      // break;
      // Uncomment to test single record
      // console.log('[COHORT MEMBERS] 🛑 Stopping after one record for testing');
      // break;
    }

    console.log('[COHORT MEMBERS] Migration completed successfully');
  } catch (err) {
    console.error('[COHORT MEMBERS] Critical error:', err);
  } finally {
    await sourceClient.end();
    await destClient.end();
    console.log('[COHORT MEMBERS] Disconnected from databases');
  }
}

async function upsertCohortMember(destClient, row) {
  try {
    const upsert = `
      INSERT INTO public."CohortMember" (
        "CohortMemberID", "CohortID", "UserID", "MemberStatus", "AcademicYearID","CreatedAt","UpdatedAt","StatusReason"
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      ON CONFLICT ("CohortMemberID") DO UPDATE SET
        "CohortID" = $2,
        "UserID" = $3,
        "MemberStatus" = $4,
        "AcademicYearID" = $5,
        "CreatedAt" = $6,
        "UpdatedAt" = $7,
        "StatusReason" = $8
    `;

    const values = [
      row.cohortMembershipId,
      row.cohortId,
      row.userId,
      row.status || null,
      row.academicYearId || null,
      row.createdAt,
      row.updatedAt,
      row.statusReason || null
    ];
console.log(values);
    await destClient.query(upsert, values);
  } catch (e) {
    console.error(`[COHORT MEMBERS] Error upserting CohortMemberID=${row.cohortMembershipId}:`, e.message);
  }
}

function assertFieldIdsConfigured() {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const missing = Object.entries(FIELD_ID_TO_COLUMN_MAPPING)
    .filter(([fieldId]) => !uuid.test(fieldId))
    .map(([, column]) => column);

  if (missing.length > 0) {
    throw new Error(`Set the fieldId in FIELD_ID_TO_COLUMN_MAPPING for: ${missing.join(', ')}`);
  }
}

/**
 * Gets the first value from a text array or string
 */
function getFirstValue(values) {
  if (!values) return null;
  if (typeof values === 'string') return values;
  if (Array.isArray(values) && values.length > 0) return values[0];
  return null;
}

/**
 * Migrates field values (context COHORTMEMBER) for one cohort member
 * from the source FieldValues table to "CohortMember" columns
 */
async function migrateCohortMemberFieldValues(sourceClient, destClient, cohortMembershipId) {
  try {
    const fieldValuesQuery = `
      SELECT fv."itemId", fv."fieldId", fv.value
      FROM public."FieldValues" fv
      WHERE fv."itemId" = $1;
    `;

    const fieldValuesResult = await sourceClient.query(fieldValuesQuery, [cohortMembershipId]);

    const memberFieldValues = {};
    for (const { fieldId, value } of fieldValuesResult.rows) {
      const normalizedFieldId = String(fieldId).toLowerCase();
      const matchingKey = Object.keys(FIELD_ID_TO_COLUMN_MAPPING).find(
        (key) => key.toLowerCase() === normalizedFieldId,
      );
      if (!matchingKey) continue;

      memberFieldValues[FIELD_ID_TO_COLUMN_MAPPING[matchingKey]] = getFirstValue(value);
    }

    if (Object.keys(memberFieldValues).length > 0) {
      await processCohortMemberFields(destClient, cohortMembershipId, memberFieldValues);
    }
  } catch (e) {
    console.error(`[COHORT MEMBERS] Error reading fields for CohortMemberID=${cohortMembershipId}:`, e.message);
  }
}

async function processCohortMemberFields(destClient, cohortMembershipId, fieldData) {
  try {
    // Build dynamic UPDATE query
    const setClause = [];
    const values = [cohortMembershipId]; // always the first parameter
    let paramIndex = 2;

    for (const [columnName, value] of Object.entries(fieldData)) {
      setClause.push(`"${columnName}" = $${paramIndex}`);
      values.push(value);
      paramIndex++;
    }

    const updateQuery = `
      UPDATE public."CohortMember"
      SET ${setClause.join(', ')}
      WHERE "CohortMemberID" = $1
    `;

    const result = await destClient.query(updateQuery, values);
    if (result.rowCount > 0) {
      console.log(`[COHORT MEMBERS] ✅ Updated ${cohortMembershipId} with ${setClause.length} field values`);
    } else {
      console.warn(`[COHORT MEMBERS] ⚠️ No CohortMember found with ID: ${cohortMembershipId}`);
    }
  } catch (e) {
    console.error(`[COHORT MEMBERS] Error updating fields for CohortMemberID=${cohortMembershipId}:`, e.message);
  }
}

if (require.main === module) {
  console.log('Running cohort-members-migration.js directly');
  migrateCohortMembers().catch(err => {
    console.error('CohortMembers migration failed with unhandled error:', err);
    process.exit(1);
  });
}

module.exports = { migrateCohortMembers };
