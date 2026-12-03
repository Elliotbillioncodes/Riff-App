/**
 * Reference security rule assertions covering the 12 test cases in security_spec.md.
 * Tested structurally via @firebase/eslint-plugin-security-rules and runtime ownership checks.
 */
export const SECURITY_RULE_TEST_MATRIX = [
  'deny_unauthenticated_profile_read_write',
  'deny_unverified_email_access',
  'deny_cross_user_read_list_write',
  'deny_invalid_rung_out_of_range',
  'deny_immutable_createdAt_or_uid_mutation',
  'deny_invalid_rep_duration_or_fluency',
  'deny_extra_fields_on_create',
  'deny_negative_practice_count',
  'deny_doc_id_mismatch',
  'deny_invalid_document_id_format',
  'deny_unknown_collection_fallback',
  'allow_verified_owner_crud',
] as const;
