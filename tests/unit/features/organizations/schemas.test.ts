/** organizations: each HTTP schema infers exactly its contract interface (compile-time equality). */
import { describe, expectTypeOf, it } from 'vitest';
import type * as z from 'zod';
import type {
  AddOrganizationMemberRequest,
  BuiltInRoleId,
  CreateOrganizationRequest,
  MyOrganization,
  MyOrganizationList,
  OrganizationMember,
  OrganizationMemberList,
  UpdateOrganizationMemberRequest,
} from '../../../../src/api/contract/index.ts';
import {
  addOrganizationMemberRequestSchema,
  createOrganizationRequestSchema,
  myOrganizationListSchema,
  myOrganizationSchema,
  organizationMemberListSchema,
  organizationMemberSchema,
  roleIdSchema,
  updateOrganizationMemberRequestSchema,
} from '../../../../src/api/worker/http/organizations.ts';

describe('organizations schemas ⇄ contract interfaces', () => {
  it('each schema infers exactly its interface', () => {
    expectTypeOf<z.infer<typeof roleIdSchema>>().toEqualTypeOf<BuiltInRoleId>();
    expectTypeOf<z.infer<typeof myOrganizationSchema>>().toEqualTypeOf<MyOrganization>();
    expectTypeOf<z.infer<typeof myOrganizationListSchema>>().toEqualTypeOf<MyOrganizationList>();
    expectTypeOf<z.infer<typeof createOrganizationRequestSchema>>().toEqualTypeOf<CreateOrganizationRequest>();
    expectTypeOf<z.infer<typeof organizationMemberSchema>>().toEqualTypeOf<OrganizationMember>();
    expectTypeOf<z.infer<typeof organizationMemberListSchema>>().toEqualTypeOf<OrganizationMemberList>();
    expectTypeOf<z.infer<typeof addOrganizationMemberRequestSchema>>().toEqualTypeOf<AddOrganizationMemberRequest>();
    expectTypeOf<
      z.infer<typeof updateOrganizationMemberRequestSchema>
    >().toEqualTypeOf<UpdateOrganizationMemberRequest>();
    // @gen:schema-types
  });
});
