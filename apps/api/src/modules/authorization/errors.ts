import { HttpStatus } from '@nestjs/common';
import { ApiError } from '../../common/api-error';

/** Authorization failures with stable codes (packages/contracts AuthorizationErrorCode). */
export const AuthorizationErrors = {
  /** The role holds a permission the caller does not have at that scope (register DR-46). */
  roleNotGrantable: () =>
    new ApiError(
      HttpStatus.FORBIDDEN,
      'auth',
      'ROLE_NOT_GRANTABLE',
      'You can only grant or remove a role whose permissions you hold yourself.',
    ),
  unknownRole: () =>
    new ApiError(HttpStatus.UNPROCESSABLE_ENTITY, 'validation', 'UNKNOWN_ROLE', 'This role does not exist here.'),
  /** A location role needs a location; an organisation role covers the whole organisation. */
  roleScope: () => ApiError.validation([{ field: 'locationId', code: 'role_scope' }]),
  lastAdministrator: () =>
    ApiError.conflict('LAST_ADMINISTRATOR', 'An organisation always keeps at least one administrator.'),
};
