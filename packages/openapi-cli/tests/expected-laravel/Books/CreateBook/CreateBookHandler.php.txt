<?php

declare(strict_types=1);

// Generated from the API definition. Do not edit.

namespace Padosoft\OpenApi\Tests\Fixtures\Generated\Books\CreateBook;

use Padosoft\OpenApi\Http\RequestContext;
use Padosoft\OpenApi\Problems\Issue;

/**
 * Add a book
 *
 * Adds a book.
 */
interface CreateBookHandler
{
    public function handle(CreateBookInput $input, RequestContext $context): CreateBookReply;

    /**
     * Server rule `isbn_checksum`.
     *
     * @return list<Issue>
     */
    public function isbnChecksum(CreateBookInput $input, RequestContext $context): array;
}
