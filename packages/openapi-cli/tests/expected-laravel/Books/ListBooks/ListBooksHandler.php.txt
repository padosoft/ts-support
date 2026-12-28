<?php

declare(strict_types=1);

// Generated from the API definition. Do not edit.

namespace Padosoft\OpenApi\Tests\Fixtures\Generated\Books\ListBooks;

use Padosoft\OpenApi\Http\RequestContext;

/**
 * List books
 *
 * Lists the books one page at a time.
 */
interface ListBooksHandler
{
    public function handle(ListBooksInput $input, RequestContext $context): ListBooksReply;
}
