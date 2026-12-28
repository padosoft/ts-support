<?php

declare(strict_types=1);

// Generated from the API definition. Do not edit.

namespace Padosoft\OpenApi\Tests\Fixtures\Generated\Books\DeleteBook;

use Padosoft\OpenApi\Http\RequestContext;

/**
 * Delete a book
 *
 * Removes a book.
 */
interface DeleteBookHandler
{
    public function handle(DeleteBookInput $input, RequestContext $context): DeleteBookReply;
}
