<?php

declare(strict_types=1);

// Generated from the API definition. Do not edit.

namespace Padosoft\OpenApi\Tests\Fixtures\Generated\Books\EditBook;

use Padosoft\OpenApi\Http\RequestContext;

/**
 * Edit a book
 *
 * Changes a book.
 */
interface EditBookHandler
{
    public function handle(EditBookInput $input, RequestContext $context): EditBookReply;
}
