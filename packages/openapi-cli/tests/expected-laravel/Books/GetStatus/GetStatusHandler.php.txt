<?php

declare(strict_types=1);

// Generated from the API definition. Do not edit.

namespace Padosoft\OpenApi\Tests\Fixtures\Generated\Books\GetStatus;

use Padosoft\OpenApi\Http\PublicRequestContext;

/**
 * Read the status
 *
 * Says how many books there are.
 */
interface GetStatusHandler
{
    public function handle(GetStatusInput $input, PublicRequestContext $context): GetStatusReply;
}
