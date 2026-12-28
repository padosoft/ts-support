<?php

declare(strict_types=1);

// Generated from the API definition. Do not edit.

namespace Padosoft\OpenApi\Tests\Fixtures\Generated\Books\GetBook;

use Padosoft\OpenApi\Http\RequestContext;

/**
 * Get a book
 *
 * Reads one book.
 */
interface GetBookHandler
{
    public function handle(GetBookInput $input, RequestContext $context): GetBookReply;
}
