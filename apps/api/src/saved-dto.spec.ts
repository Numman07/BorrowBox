import 'reflect-metadata';
import { SavedController } from './saved/saved.controller';
import { ListSavedQueryDto } from './saved/dto/list-saved-query.dto';

/**
 * Regression test for the Phase 3 DTO bug: DTOs used as @Body()
 * or @Query() parameter types must be value imports, never
 * `import type`, or Nest's design:paramtypes metadata collapses
 * to Object and the global ValidationPipe either rejects every
 * property or skips validation entirely (in the production
 * build).
 */
describe('saved DTO metadata', () => {
  it('keeps ListSavedQueryDto as the @Query() parameter type of listSaved', () => {
    const paramTypes = Reflect.getMetadata(
      'design:paramtypes',
      SavedController.prototype,
      'listSaved',
    ) as unknown[];
    expect(paramTypes[1]).toBe(ListSavedQueryDto);
  });
});
