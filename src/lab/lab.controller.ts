import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { Can } from '@nestjs/authorization';
import type { z } from 'zod';
import { idParamSchema } from '../users/users.schemas.js';
import { LabPolicy } from './lab.policy.js';
import {
  catalogQuerySchema,
  createLabTestSchema,
  createOrderSchema,
  enterResultsSchema,
  listOrdersQuerySchema,
  updateLabTestSchema,
  type CreateLabTestInput,
  type CreateOrderInput,
  type EnterResultsInput,
  type ListOrdersQuery,
  type UpdateLabTestInput,
} from './lab.schemas.js';
import { LabService } from './lab.service.js';

@Controller()
export class LabController {
  constructor(private readonly lab: LabService) {}

  @Get('lab-tests')
  @Can(LabPolicy, 'viewCatalog')
  catalog(@Query({ schema: catalogQuerySchema }) query: z.infer<typeof catalogQuerySchema>) {
    return this.lab.catalog(query.includeInactive);
  }

  @Post('lab-tests')
  @Can(LabPolicy, 'manageCatalog')
  createTest(@Body({ schema: createLabTestSchema }) body: CreateLabTestInput) {
    return this.lab.createTest(body);
  }

  @Patch('lab-tests/:id')
  @Can(LabPolicy, 'manageCatalog')
  updateTest(@Param('id', { schema: idParamSchema }) id: string, @Body({ schema: updateLabTestSchema }) body: UpdateLabTestInput) {
    return this.lab.updateTest(id, body);
  }

  @Get('lab-orders')
  @Can(LabPolicy, 'view')
  listOrders(@Query({ schema: listOrdersQuerySchema }) query: ListOrdersQuery) {
    return this.lab.listOrders(query);
  }

  @Get('lab-orders/:id')
  @Can(LabPolicy, 'view')
  getOrder(@Param('id', { schema: idParamSchema }) id: string) {
    return this.lab.getOrder(id);
  }

  @Post('lab-orders')
  @Can(LabPolicy, 'order')
  createOrder(@Body({ schema: createOrderSchema }) body: CreateOrderInput) {
    return this.lab.createOrder(body);
  }

  @Post('lab-orders/:id/items/:itemId/collect')
  @HttpCode(200)
  @Can(LabPolicy, 'process')
  collect(@Param('id', { schema: idParamSchema }) id: string, @Param('itemId', { schema: idParamSchema }) itemId: string) {
    return this.lab.collectSample(id, itemId);
  }

  @Post('lab-orders/:id/items/:itemId/results')
  @HttpCode(200)
  @Can(LabPolicy, 'process')
  results(
    @Param('id', { schema: idParamSchema }) id: string,
    @Param('itemId', { schema: idParamSchema }) itemId: string,
    @Body({ schema: enterResultsSchema }) body: EnterResultsInput,
  ) {
    return this.lab.enterResults(id, itemId, body);
  }

  @Post('lab-orders/:id/items/:itemId/cancel')
  @HttpCode(200)
  @Can(LabPolicy, 'order')
  cancel(@Param('id', { schema: idParamSchema }) id: string, @Param('itemId', { schema: idParamSchema }) itemId: string) {
    return this.lab.cancelItem(id, itemId);
  }
}
