<?php

declare(strict_types=1);

// Generated from the API definition. Do not edit.

namespace Padosoft\OpenApi\Tests\Fixtures\Generated\Books\ImportBooks;

use Padosoft\OpenApi\Http\RequestContext;

/**
 * Import books
 *
 * Imports many books at once.
 */
interface ImportBooksHandler
{
    public function handle(ImportBooksInput $input, RequestContext $context): ImportBooksReply;
}
